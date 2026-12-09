// Real adapters for the UI's training / plans / analytics contracts over TRAINING's domain modules.
// Methods without a backend throw the injected NotImplementedError (never fake data).
import type { Db, IdSource, TimeSource } from '../shared/platform';
import type { Color, DeviceBudgets, MistakeTier, Phase, SearchLimits, TimeFlag } from '../shared/types';
import type { AnalysisProvider, ExplorerPort, TablebasePort } from '../shared/ports';
import * as mg from '../domain/middlegame';
import * as eg from '../domain/endgames';
import * as lab from '../domain/openingsLab';
import { ecoInSpec } from '../data/seedContent';
import type { BackgroundJobs } from './backgroundJobs';
import { NoveltyJobs } from './noveltyJobs';
import { attachOpeningBriefings } from '../data/seedContent';
import { buildPdf, type PdfBlock } from '../services/pdfWriter';
import * as cal from '../domain/calibration';
import * as wp from '../domain/woodpecker';
import * as plan from '../domain/planGenerator';
import { KPI_SPECS } from '../domain/readinessEngine';
import { STANDARD_START_SQL } from '../domain/startPosition';
import { getWeeklyPlan } from '../domain/planGenerator';
import { getNode, type SrsSession, type SessionItem } from '../domain/srsScheduler';
import { detectPhase, positionFromFen, uciLineToSan } from '../domain/featureExtractor';
import { playUci } from '../domain/drawRules';
import type { TrainingServices as CoreTraining } from '../services/trainingServices';
import type {
  AnalyticsService, ArsenalSummary, CalibrationStatus, DrillReply, EndgamePosition, JournalItem, MiddlegameExercise, MiddlegameKind, OpeningDebrief,
  PlansService, Puzzle, SessionStepKind, SrsCard, TodayPlan, Tournament, TrainingServices, WarRoomData, WoodpeckerState, RouteName,
} from '../ui/services';

type NotImpl = (method: string, why: string) => Error;
const turnOf = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'BLACK' : 'WHITE');
const fullmove = (fen: string) => Number(fen.split(' ')[5] ?? '1') || 1;
const json = <T>(t: unknown, fb: T): T => { try { return t == null ? fb : (JSON.parse(String(t)) as T); } catch { return fb; } };

function toPuzzle(p: wp.PuzzleRow, blindThreshold: number): Puzzle {
  const moves = json<string[]>(p.moves_uci, []);
  const fen = moves[0] ? playUci(p.fen, moves[0]) : p.fen;
  return {
    id: p.puzzle_id, fen, rating: p.rating, themes: json<string[]>(p.themes, []), playerColor: turnOf(fen), blind: wp.isBlindPuzzle(p.rating, blindThreshold),
    moves: Math.max(1, Math.ceil((moves.length - 1) / 2)),
  };
}

/** Plays a UCI line from `fen`; null when any move is illegal. */
function playLine(fen: string, line: readonly string[]): string | null {
  let cur = fen;
  for (const u of line) {
    try { cur = playUci(cur, u); } catch { return null; }
    if (!cur) return null;
  }
  return cur;
}

function firstLegalUci(fen: string): string | null {
  const pos = positionFromFen(fen);
  for (const [from, dests] of pos.allDests()) {
    for (const to of dests) {
      const sq = (s: number) => 'abcdefgh'[s & 7]! + String((s >> 3) + 1);
      const promo = pos.board.get(from)?.role === 'pawn' && ((to >> 3) === 7 || (to >> 3) === 0) ? 'q' : '';
      return sq(from) + sq(to) + promo;
    }
  }
  return null;
}

/**
 * Multi-move puzzle driver (FR-TAC-04, §3.7): after each player move, the solution's forced reply is auto-played.
 * Normal puzzles stop as soon as the player leaves the solution (immediate feedback). Silent mode (blind submissions at
 * or above the threshold, and the calibration test) never reveals correctness: off the solution the engine answers
 * ("branching engine replies") and the whole line is graded at the end.
 */
export async function puzzleReply(p: wp.PuzzleRow, line: readonly string[], silent: boolean, analysis: AnalysisProvider | null, limits: SearchLimits): Promise<DrillReply> {
  const moves = json<string[]>(p.moves_uci, []);
  const start = moves[0] ? playUci(p.fen, moves[0]) : p.fen;
  const solution = moves.slice(1);
  const fen = playLine(start, line);
  if (!fen) throw new Error('Illegal move');
  if (line.length % 2 === 0) return { replyUci: null, done: false };
  const onTrack = line.every((u, i) => u === solution[i]);
  const needed = Math.ceil(solution.length / 2);
  if (positionFromFen(fen).isEnd()) return { replyUci: null, done: true };
  if (!silent) {
    if (!onTrack || line.length >= solution.length) return { replyUci: null, done: true };
    return { replyUci: solution[line.length]!, done: false };
  }
  if (Math.ceil(line.length / 2) >= needed) return { replyUci: null, done: true };
  if (onTrack && solution[line.length]) return { replyUci: solution[line.length]!, done: false };
  if (analysis) {
    const r = await analysis.analyse(fen, { ...limits, multiPv: 1 });
    const mv = r.bestMove ?? r.lines[0]?.moves[0];
    if (mv) return { replyUci: mv, done: false };
  }
  const any = firstLegalUci(fen);
  return any ? { replyUci: any, done: false } : { replyUci: null, done: true };
}

function exerciseView(e: mg.Exercise, kind: MiddlegameKind): MiddlegameExercise {
  const side = e.tree.solver_side === 'WHITE' ? 'White' : 'Black';
  const announced = e.tree.announced_san;
  let prompt = e.prompt || `${side} to move. Find the best move.`;
  if (announced.length) prompt += ` First play these moves in your head: ${lab.formatSanLine(e.tree.start_fen, announced, 20)}. Then give ${side}'s best line.`;
  if (e.prophylaxis_prompt) prompt = `${e.prophylaxis_prompt} ${prompt}`;
  return {
    id: e.id, kind, title: e.title, fen: e.fen, prompt, playerColor: e.tree.solver_side,
    pillar: mg.ELITE_PILLARS.find((p) => p.pillar === e.pillar)?.id ?? e.pillar.toLowerCase(),
    ...(e.calc_depth_plies !== null ? { plies: e.calc_depth_plies } : {}), difficulty: e.difficulty_rating, structure: e.structure_tag, eco: e.eco_code,
    announcedSan: announced, solveFen: e.tree.solve_fen, requiredMoves: mg.requiredSolverMoves(e), onlyMove: e.tree.only_move,
    prophylaxisPrompt: e.prophylaxis_prompt,
  };
}

function endgameView(p: eg.CurriculumPosition): EndgamePosition {
  return { id: p.id, title: p.title, fen: p.fen, playerColor: p.playerColor, goal: p.goal, verification: p.verification, pieces: p.pieces,
    explanation: p.explanation, level: p.level, theme: p.theme };
}

export interface RealTrainingDeps {
  db: Db; time: TimeSource; ids: IdSource; training: CoreTraining; tablebase: TablebasePort;
  /** On-device engine (grading alternatives, blind replies, novelty soundness). */
  analysis?: AnalysisProvider | null;
  explorer?: ExplorerPort | null;
  /** True when a Lichess token is present (Explorer needs it). */
  hasLichessToken?(): Promise<boolean>;
  /** Downloads an opponent's recent games as PGN through the Lichess queue (games export endpoint). */
  fetchOpponentPgn?(username: string): Promise<string>;
  /** Throws while a live game (in-app tournament game or Lichess bot game) forbids engine output (Invariant 5, FR-LICH-09). */
  assertAnalysisAllowed?(what: string, opts?: { allowEndgameGameId?: string }): Promise<void>;
  isOnline(): Promise<boolean>;
  /** Progress-notification wrapper for long jobs (Novelty Lab); optional. */
  jobs?: BackgroundJobs | null;
  /** Shared Novelty Lab job (the integration layer exposes its start/status/cancel); created here when absent. */
  novelty?: NoveltyJobs;
  runBenchmark(): Promise<DeviceBudgets>;
  budgets(): DeviceBudgets | undefined;
  onCalibrationChanged(): Promise<void>;
  notImplemented: NotImpl;
}

/** Members realServices.ts adds on top of the facade built here (Novelty job, trap alerts, model-game links, Day-30). */
export type OpeningsExtras = 'noveltyStart' | 'noveltyStatus' | 'noveltyCancel' | 'trapAlerts' | 'modelGames';
export type RealTrainingFacade = Omit<TrainingServices, 'openings'> & { openings: Omit<TrainingServices['openings'], OpeningsExtras> };
export type RealAnalyticsFacade = Omit<AnalyticsService, 'day30Proposals' | 'acceptDay30' | 'maintenance'>;

export function createRealTraining(d: RealTrainingDeps): RealTrainingFacade {
  const { db, time, ids, training } = d;
  let session: SrsSession | null = null;
  const allowed = async (what: string) => { await d.assertAnalysisAllowed?.(what); };
  /** Engine for grading, or null while a live game forbids engine use. */
  const engineIfAllowed = async (): Promise<AnalysisProvider | null> => {
    if (!d.analysis) return null;
    try { await allowed('Engine checks'); return d.analysis; } catch { return null; }
  };
  const limits = (): SearchLimits => d.budgets()?.perMode.COACH_LIVE ?? { depth: 14 };
  const novelty = d.novelty ?? new NoveltyJobs({
    db, time, explorer: d.explorer, analysis: d.analysis, isOnline: d.isOnline, hasLichessToken: d.hasLichessToken,
    assertAnalysisAllowed: (what) => allowed(what), budgets: d.budgets, jobs: d.jobs ?? null,
  });
  const puzzleMode = new Map<string, 'LADDER' | 'WARMUP' | 'FAILED_SET' | 'ROUND'>();

  const openRun = () => cal.dedupeOpenRuns(db);
  const puzzleRow = (id: string) => db.get<wp.PuzzleRow>('SELECT * FROM puzzles WHERE puzzle_id = ?', [id]);
  const blindThreshold = async () => (await cal.readSettings(db)).blind_submission_threshold;

  const status = async (): Promise<CalibrationStatus> => {
    const p = await cal.ensureProfile(db, time);
    const a = await cal.sparringAssessment(db);
    const initial = await db.get<cal.CalibrationRunRow>("SELECT * FROM calibration_runs WHERE run_type = 'INITIAL' ORDER BY rowid DESC LIMIT 1");
    const b = d.budgets();
    const seed = p.reported_lichess_rapid ?? cal.SEED_LICHESS_RAPID;
    return {
      benchmarkDone: !!b, ...(b ? { budgets: b } : {}),
      assessmentGamesPlayed: a.counted, assessmentGamesRequired: cal.MIN_ASSESSMENT_GAMES, provisional: a.counted < cal.MIN_ASSESSMENT_GAMES,
      puzzleTestDone: initial?.puzzle_test_score != null, levelCheckDone: !!initial?.completed_at,
      levelCheckSkipped: !!(await db.get("SELECT 1 FROM audit_log WHERE event = 'LEVEL_CHECK_SKIPPED' LIMIT 1")),
      rating: p.calibrated_rating ?? seed,
      calibratedRating: p.calibrated_rating, puzzleRating: p.calibrated_puzzle_rating, baselineStartedAt: p.baseline_started_at,
      seedRating: seed,
    };
  };

  const repertoireSummaries = async (): Promise<ArsenalSummary[]> => {
    const reps = await training.repertoire.list();
    const now = time.nowIso();
    const out: ArsenalSummary[] = [];
    for (const r of reps) {
      const leaves = await db.get<{ c: number }>(
        'SELECT COUNT(*) AS c FROM repertoire_nodes n WHERE n.repertoire_id = ? AND NOT EXISTS (SELECT 1 FROM repertoire_nodes c WHERE c.parent_id = n.id)', [r.id]);
      const due = await db.get<{ c: number }>(
        'SELECT COUNT(*) AS c FROM repertoire_nodes WHERE repertoire_id = ? AND is_player_move = 1 AND srs_next_review_at <= ?', [r.id, now]);
      out.push({ id: r.id, name: r.name, color: r.color, coverage: r.coverage, arsenalType: r.arsenal_type, lineCount: Number(leaves?.c ?? 0),
        retentionPct: r.retention_pct, dueCount: Number(due?.c ?? 0), version: r.version });
    }
    return out;
  };

  const woodpeckerState = async (): Promise<WoodpeckerState> => {
    const set = await db.get<wp.WoodpeckerSetRow>("SELECT * FROM woodpecker_sets WHERE status != 'COMPLETED' ORDER BY created_at DESC, rowid DESC LIMIT 1");
    if (!set) return { setId: null, size: 0, cycle: 0, cycleDays: wp.INITIAL_CYCLE_DAYS, solved: 0, cooldownUntil: null, locked: false, overrideAllowed: true };
    const size = Number((await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM woodpecker_set_puzzles WHERE set_id = ?', [set.id]))?.c ?? 0);
    const cyc = set.locked_at ? await wp.currentCycle(db, set.id) : undefined;
    const attempted = cyc ? Number((await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM woodpecker_attempts WHERE cycle_id = ?', [cyc.id]))?.c ?? 0) : 0;
    return {
      setId: set.id, size, cycle: cyc?.cycle_number ?? 0, cycleDays: cyc?.target_duration_days ?? set.initial_cycle_days,
      solved: cyc?.solved_correct ?? 0, cooldownUntil: set.cooldown_until, locked: !!set.locked_at, overrideAllowed: true,
      status: set.status === 'DRAFT' || set.status === 'COOLDOWN' ? set.status : 'ACTIVE', attempted,
    };
  };

  return {
    calibration: {
      status,
      async runBenchmark() { return d.runBenchmark(); },
      async start(type) {
        await training.calibration.start(type); // reuses the open run (one at a time)
        return status();
      },
      async skip() {
        if (!(await db.get("SELECT 1 FROM audit_log WHERE event = 'LEVEL_CHECK_SKIPPED' LIMIT 1"))) await cal.audit(db, ids, time, 'LEVEL_CHECK_SKIPPED', {});
        return status();
      },
      async puzzleTest() {
        const rating = await cal.currentPuzzleRating(db);
        const rows = await db.all<wp.PuzzleRow>('SELECT * FROM puzzles ORDER BY ABS(rating - ?) LIMIT ?', [rating, cal.DEFAULT_PROTOCOL.puzzleTestCount]);
        if (!rows.length) throw new Error('No puzzles are installed yet, so the puzzle test cannot run.');
        const th = await blindThreshold();
        return rows.sort((a, b) => a.rating - b.rating).map((p) => toPuzzle(p, th));
      },
      async submitPuzzleTest(answers) {
        const open = await openRun();
        const run = open?.run_type === 'INITIAL' ? open.id : await training.calibration.start('INITIAL');
        const graded: cal.PuzzleTestAnswer[] = [];
        for (const a of answers) {
          const p = await puzzleRow(a.puzzleId);
          if (!p) continue;
          // The whole line is graded (your moves + the auto-played replies); a lone first move only solves one-move puzzles.
          const sub = a.uciLine ?? (a.uci ? [a.uci] : []);
          graded.push({ puzzleId: p.puzzle_id, puzzleRating: p.rating, correct: wp.gradePuzzleLine(p.fen, json<string[]>(p.moves_uci, []), sub).correct, submittedMoves: sub, timeSpentMs: a.timeMs });
        }
        await training.calibration.submitPuzzleTest(run, graded);
        return status();
      },
      async complete() {
        const run = await openRun();
        if (!run) throw new Error('Start a calibration first');
        await training.calibration.complete(run.id);
        await d.onCalibrationChanged();
        return status();
      },
    },
    repertoire: {
      list: repertoireSummaries,
      async importPgn(arsenalId, pgn) {
        await training.repertoire.importPgn(arsenalId, pgn);
        await attachOpeningBriefings(db); // FR-OPEN-02: shipped briefings attach by FEN / ECO
        const s = (await repertoireSummaries()).find((a) => a.id === arsenalId);
        if (!s) throw new Error('Unknown arsenal');
        return s;
      },
    },
    srs: {
      async buildSession() {
        session = await training.srs.buildSession();
        const cards: SrsCard[] = [];
        for (const it of session.items as readonly SessionItem[]) {
          if (it.kind === 'CARD') {
            const node = await getNode(db, it.nodeId);
            const b = json<Record<string, unknown>>(node?.concept_briefing, {});
            const briefing = typeof b.summary === 'string' ? b.summary : undefined;
            cards.push({ nodeId: it.nodeId, arsenalId: it.repertoireId, fen: it.fen, playerColor: turnOf(it.fen), moveNumber: fullmove(it.fen),
              ...(briefing ? { briefing } : {}), firstTime: it.isNew });
          } else {
            cards.push({ nodeId: `shock:${it.anchorNodeId}`, arsenalId: it.repertoireId, fen: it.fenAfterShock, playerColor: turnOf(it.fenAfterShock),
              moveNumber: fullmove(it.fenAfterShock), isShock: true });
          }
        }
        return { cards, shockPct: Math.round((await cal.readSettings(db)).shock_injection_rate * 100) };
      },
      async review(nodeId, playedUci) {
        if (!session) throw new Error('Start an opening session first');
        if (nodeId.startsWith('shock:')) {
          const out = await session.answerShock(nodeId.slice(6), playedUci);
          const ok = out.winProbDrop === null || out.winProbDrop < 7;
          return { correct: ok, expectedSan: '', explanation: out.winProbDrop === null
            ? `You answered the surprise move with ${out.playerReplySan}. (No engine check was possible.)`
            : `You answered the surprise move with ${out.playerReplySan}; it cost ${out.winProbDrop.toFixed(1)}% winning chances.`, requeued: false };
        }
        const out = await session.review(nodeId, playedUci);
        return { correct: out.correct, expectedSan: out.expectedSan, ...(out.explanation ? { explanation: out.explanation } : {}), requeued: !out.correct };
      },
    },
    openings: {
      async debriefs() {
        const rows = await db.all<{ id: string; repertoire_exit_ply: number | null; repertoire_exit_by: 'PLAYER' | 'OPPONENT' | 'NONE' }>(
          'SELECT id, repertoire_exit_ply, repertoire_exit_by FROM games WHERE repertoire_exit_by IS NOT NULL ORDER BY started_at DESC LIMIT 20');
        const out: OpeningDebrief[] = [];
        for (const r of rows) {
          const lineId = await lab.lineTestFor(db, r.id);
          if (lineId) {
            const rep = await lab.lineTestReport(db, r.id, lineId);
            out.push({ gameId: r.id, exitPly: rep.exitPly, deviatedBy: rep.deviatedBy, ...(rep.playedSan ? { playedSan: rep.playedSan } : {}),
              ...(rep.bookSan ? { bookSan: rep.bookSan } : {}), ...(rep.idea ? { idea: rep.idea } : {}), lineTest: { lineId, completedLine: rep.completedLine } });
            continue;
          }
          const m = r.repertoire_exit_ply ? await db.get<{ san: string }>('SELECT san FROM game_moves WHERE game_id = ? AND ply = ?', [r.id, r.repertoire_exit_ply]) : undefined;
          out.push({ gameId: r.id, exitPly: r.repertoire_exit_ply, deviatedBy: r.repertoire_exit_by, ...(m ? { playedSan: m.san } : {}) });
        }
        return out;
      },
      async lineTestOptions() {
        return (await lab.lineTestOptions(db)).map((o) => ({ lineId: o.lineId, name: o.name, startingFen: o.startingFen, playerColor: o.playerColor }));
      },
      async noveltyScan(ecoRoot) {
        // Runs as the paginated background job and waits for it, so the screen keeps its simple "scan → lines" contract.
        // The same job can be started / polled / cancelled without blocking through the extra methods on RealServicesHandle.
        await novelty.start(ecoRoot);
        const st = await novelty.wait();
        if (st.state === 'FAILED') throw new Error(st.message ?? 'The Novelty Lab scan failed.');
        return st.lines;
      },
    },
    scouting: {
      async buildDossier(i) {
        let pgnText = i.pgnText ?? '';
        const user = i.lichessUsername?.trim();
        if (user) {
          if (!(await d.isOnline())) {
            if (!pgnText) throw new Error('Looking up a Lichess username needs internet. Offline, paste their games as PGN instead.');
          } else if (d.fetchOpponentPgn) {
            pgnText = `${await d.fetchOpponentPgn(user)}\n\n${pgnText}`.trim();
          } else if (!pgnText) {
            throw new Error('Lichess downloads are not available on this device; paste their games as PGN instead.');
          }
        }
        if (!pgnText.trim()) throw new Error('Give a Lichess username (online) or paste their games as PGN.');
        const dz = await training.scouting.buildDossier({ opponentName: i.opponentName, lichessUsername: user ?? null, pgnText });
        const summary = [
          `${dz.gamesAnalyzed} games analysed.`,
          ...dz.weakestLines.map((w) => `As ${w.opponentColor === 'WHITE' ? 'White' : 'Black'} they score ${Math.round(w.opponentScorePct)}% after ${w.sanLine.join(' ')} (${w.games} games).`),
        ];
        return { id: dz.id, opponentName: dz.opponentName, summary, drillCount: dz.killPrep.length, minutes: dz.killPrep.reduce((n, k) => n + k.minutes, 0) };
      },
    },
    middlegame: {
      async list(kind, pillar, filter) {
        const rows = await mg.listExercises(db, { kind, ...(pillar ? { pillar } : {}), ...(filter ?? {}), rating: await cal.currentRating(db) });
        return rows.map((e) => exerciseView(e, kind));
      },
      async reply(exerciseId, uciLine) {
        const ex = await mg.getExercise(db, exerciseId);
        if (!ex) throw new Error('Unknown exercise');
        return mg.exerciseReply(ex, uciLine, { analysis: await engineIfAllowed(), limits: limits() });
      },
      async submit(exerciseId, answer) {
        const r = await mg.submitAttempt(db, ids, time, { exerciseId, ...answer }, { analysis: await engineIfAllowed(), limits: limits() });
        return { correct: r.correct, expectedSan: r.expectedSan, explanation: r.explanation, solutionSan: r.solutionSan, alignment: r.alignment, acceptedBy: r.acceptedBy };
      },
      pillars: () => mg.pillarProgress(db),
      async weeklyAssessment() {
        const w = await mg.weeklyAssessment(db, time);
        return { attempts: w.attempts, passRate: w.passRate, weakestPillar: w.weakestPillar, needsWork: w.needsWork, blindAccuracy: w.blindAccuracy, byPillar: w.byPillar };
      },
      async playbooks() {
        const rows = await db.all<{ id: string; title: string; body: string }>("SELECT id, title, body FROM content_items WHERE content_type = 'STRUCTURE_GUIDE' AND published = 1 ORDER BY title");
        const views = rows.map((r) => {
          const b = json<{ structure_tag?: string; summary?: string; plans?: { white?: string[]; black?: string[] }; eco_codes?: string[] }>(r.body, {});
          return { id: r.id, title: r.title, structure: b.structure_tag ?? '', summary: b.summary ?? '', plansWhite: b.plans?.white ?? [], plansBlack: b.plans?.black ?? [], ecoCodes: b.eco_codes ?? [] };
        });
        // FR-MID-01 / M-9: the structures the player's own repertoire produces come first, most frequent first
        // (number of repertoire positions whose ECO code falls inside the structure's ECO ranges); ties by title.
        const freq = await db.all<{ eco_code: string; n: number }>(
          'SELECT n.eco_code, COUNT(*) AS n FROM repertoire_nodes n JOIN repertoires r ON r.id = n.repertoire_id WHERE r.is_active = 1 AND n.eco_code IS NOT NULL GROUP BY n.eco_code');
        const weight = (specs: string[]) => freq.reduce((sum, f) => sum + (specs.some((sp) => ecoInSpec(f.eco_code, sp)) ? Number(f.n) : 0), 0);
        return views.map((v) => ({ v, w: weight(v.ecoCodes) })).sort((a, b) => b.w - a.w || (a.v.title < b.v.title ? -1 : a.v.title > b.v.title ? 1 : 0)).map((x) => x.v);
      },
    },
    tactics: {
      async nextPuzzle(mode) {
        let row: wp.PuzzleRow | undefined;
        if (mode === 'ROUND') {
          const w = await woodpeckerState();
          row = w.setId && w.status === 'ACTIVE' ? await training.woodpecker.nextPuzzle(w.setId) : undefined;
        } else if (mode === 'LADDER') row = await training.tactics.nextLadder();
        else if (mode === 'WARMUP') row = (await training.tactics.nextMotif())?.puzzle;
        else {
          const f = (await training.tactics.failedPuzzles())[0];
          row = f ? await puzzleRow(f.puzzle_id) : undefined;
        }
        if (!row) return null;
        puzzleMode.set(row.puzzle_id, mode === 'FAILED' ? 'FAILED_SET' : mode);
        return toPuzzle(row, await blindThreshold());
      },
      async reply(puzzleId, uciLine, opts) {
        const p = await puzzleRow(puzzleId);
        if (!p) throw new Error('Unknown puzzle');
        const silent = !!opts?.silent || wp.isBlindPuzzle(p.rating, await blindThreshold());
        return puzzleReply(p, uciLine, silent, silent ? await engineIfAllowed() : null, limits());
      },
      async submit(puzzleId, uciLine, timeMs) {
        const p = await puzzleRow(puzzleId);
        if (!p) throw new Error('Unknown puzzle');
        const moves = json<string[]>(p.moves_uci, []);
        const start = moves[0] ? playUci(p.fen, moves[0]) : p.fen;
        if (puzzleMode.get(puzzleId) === 'ROUND') {
          // A Repeat-rounds puzzle counts toward the round, never toward the puzzle rating.
          const w = await woodpeckerState();
          if (!w.setId) throw new Error('There is no round in progress.');
          const r = await training.woodpecker.submit({ setId: w.setId, puzzleId, submittedMoves: uciLine, timeSpentMs: timeMs });
          return { correct: r.correct, solutionSan: uciLineToSan(start, r.solution) };
        }
        const r = await training.tactics.submit({ puzzleId, mode: (puzzleMode.get(puzzleId) ?? 'LADDER') as 'LADDER' | 'WARMUP' | 'FAILED_SET', submittedMoves: uciLine, timeSpentMs: timeMs });
        return { correct: r.correct, solutionSan: uciLineToSan(start, r.solution), newRating: r.ratingAfter };
      },
      rating: () => cal.currentPuzzleRating(db),
      async failedPuzzles() {
        const th = await blindThreshold();
        const rows = await db.all<wp.PuzzleRow>('SELECT p.* FROM failed_puzzles f JOIN puzzles p ON p.puzzle_id = f.puzzle_id ORDER BY f.first_failed_at');
        return rows.map((p) => toPuzzle(p, th));
      },
    },
    woodpecker: {
      state: woodpeckerState,
      async createSet(size) {
        await training.woodpecker.createSet({ title: `Woodpecker ${time.nowIso().slice(0, 10)}`, size, puzzleRating: await cal.currentPuzzleRating(db) });
        return woodpeckerState();
      },
      async startCycle(override) {
        const s = await woodpeckerState();
        if (!s.setId) throw new Error('Create a set first.');
        if (!s.locked) await training.woodpecker.startSet(s.setId);
        else await training.woodpecker.startNextCycle(s.setId, !!override);
        return woodpeckerState();
      },
    },
    journal: {
      async due() {
        const rows = await training.journal.due();
        const out: JournalItem[] = [];
        for (const r of rows) {
          const src = r.source_game_move_id ? await db.get<{ game_id: string }>('SELECT game_id FROM game_moves WHERE id = ?', [r.source_game_move_id]) : undefined;
          const tags = json<string[]>(r.mistake_tags, []);
          const phase: Phase = r.phase ?? detectPhase(r.fen);
          out.push({ id: r.id, fen: r.fen, playerColor: r.player_color, theme: tags[0] ?? phase.toLowerCase(), phase, tier: r.mistake_tier as MistakeTier,
            streak: r.consecutive_clean_solves, dueAt: r.srs_next_review_at, ...(src ? { sourceGameId: src.game_id } : {}) });
        }
        return out;
      },
      async submit(itemId, uci) {
        const row = await db.get<{ fen: string }>('SELECT fen FROM mistake_journal WHERE id = ?', [itemId]);
        if (!row) throw new Error('Unknown journal item');
        const r = await training.journal.submit(itemId, [uci]);
        return { correct: r.clean, streak: r.consecutiveCleanSolves, graduated: r.mastered, bestSan: uciLineToSan(row.fen, r.bestLineUci.slice(0, 1))[0] ?? '' };
      },
    },
    endgames: {
      async curriculum() { return (await eg.curriculum(db)).map(endgameView); },
      async torture() {
        const online = await d.isOnline();
        return { online, positions: (await eg.tortureList(db, online)).map((p) => ({ ...endgameView(p), available: p.available, reason: p.reason })) };
      },
      async tortureFeedback(gameId) {
        await d.assertAnalysisAllowed?.('Tablebase feedback', { allowEndgameGameId: gameId });
        const f = await eg.tortureFeedback(db, d.tablebase, await d.isOnline(), gameId);
        return { available: f.available, message: f.message, source: f.source, ...(f.resultKept !== undefined ? { resultKept: f.resultKept } : {}),
          ...(f.dtzAfter !== undefined ? { dtz: f.dtzAfter } : {}), ...(f.fiftyMoveWarning !== undefined ? { fiftyMoveWarning: f.fiftyMoveWarning } : {}) };
      },
      async decompositionNext(sourceId) {
        const st = await eg.decompositionNext(db, sourceId);
        if (!st) return null;
        return {
          id: `${st.sourceId}#${st.index}`, title: `From your game: ${st.label} (step ${st.index + 1} of ${st.total})`, fen: st.fen, playerColor: st.playerColor,
          goal: st.goal, verification: 'ENGINE', pieces: st.pieces,
          explanation: st.stripped.length ? `Removed for now: ${st.stripped.join(', ')}. Master the simpler ending, then the pieces come back.` : 'The full ending from your game.',
          step: { sourceId: st.sourceId, index: st.index, total: st.total, label: st.label, stripped: st.stripped },
        };
      },
      sparring: () => eg.sparringSummary(db),
    },
  };
}

// ---------------------------------------------------------------------------------------------- plans
const FOCUS_ROUTE: Record<plan.PlanModule, RouteName> = { OPENING: 'openings', MIDDLEGAME: 'middlegame', TACTICS: 'tactics', ENDGAME: 'endgames', STAMINA: 'play' };
const FOCUS_LABEL: Record<plan.PlanModule, string> = { OPENING: 'Openings', MIDDLEGAME: 'Middlegame', TACTICS: 'Tactics', ENDGAME: 'Endgames', STAMINA: 'Stamina' };
const ITEM_KIND: Record<plan.SessionItemType, SessionStepKind> = { WARMUP: 'WARMUP', FOCUSED_MODULE: 'FOCUS', SPARRING: 'SPARRING', REVIEW: 'REVIEW' };
const ITEM_TITLE: Record<SessionStepKind, string> = { WARMUP: 'Tactics warm-up', FOCUS: 'Focus module', SPARRING: 'Sparring game', REVIEW: 'Review your game and mistakes' };

export function createRealPlans(d: { db: Db; time: TimeSource; ids: IdSource; training: CoreTraining; onTournamentChanged?: () => void | Promise<void> }): PlansService {
  const { db, time, training } = d;
  const today = async (): Promise<TodayPlan> => {
    const { sessionId, day } = await training.plans.today();
    await cal.startBaselineIfNeeded(db, time); // D-29: the 30-day baseline starts on the first plan day
    const row = await db.get<{ item_results: string }>('SELECT item_results FROM training_sessions WHERE id = ?', [sessionId]);
    const done = new Set(json<unknown[]>(row?.item_results, []).map(String));
    const steps = day.items.map((it) => {
      const kind = ITEM_KIND[it.type];
      const target: RouteName = kind === 'WARMUP' ? 'tactics' : kind === 'SPARRING' ? 'play' : kind === 'REVIEW' ? 'review' : day.focus ? FOCUS_ROUTE[day.focus] : 'openings';
      const title = kind === 'FOCUS' && day.focus ? (/LIGHT/.test(it.module) ? 'Light opening review' : `${FOCUS_LABEL[day.focus]} practice`) : ITEM_TITLE[kind];
      return { kind, title, minutes: it.minutes, done: done.has(kind), target };
    });
    return { date: day.date, steps, focus: day.focus ? FOCUS_LABEL[day.focus] : 'Rest', restDay: day.rest };
  };
  const tournament = async (): Promise<Tournament | null> => {
    const t = (await cal.readSettings(db)).tournament;
    if (!t) return null;
    const daysLeft = Math.max(0, plan.daysBetween(plan.dateOnly(time.nowIso()), t.date));
    const ph = plan.countdownDay(daysLeft, false).phase;
    const phase: Tournament['phase'] = ph === 'SHARPEN' ? 'SHARPEN' : ph === 'TAPER' ? 'TAPER' : ph === 'BUILD' || ph === 'NONE' ? 'BUILD' : 'EVENT_WEEK';
    return { name: t.name, date: t.date, daysLeft, phase };
  };
  return {
    today,
    async week() {
      const ws = plan.weekStartOf(plan.dateOnly(time.nowIso()));
      const p = (await getWeeklyPlan(db, ws)) ?? (await training.plans.week()).plan;
      const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      const days = [];
      for (const day of p.days) {
        const s = await db.get<{ completed: number }>('SELECT completed FROM training_sessions WHERE session_date = ?', [day.date]);
        const dow = (new Date(`${day.date}T00:00:00Z`).getUTCDay() + 6) % 7;
        days.push({ date: day.date, label: labels[dow]!, focus: day.rest ? 'Rest' : day.focus ? FOCUS_LABEL[day.focus] : '—', minutes: day.minutes, done: s?.completed === 1 });
      }
      const weights: Record<string, number> = {};
      for (const [k, v] of Object.entries(p.weights)) weights[FOCUS_LABEL[k as plan.PlanModule]] = Math.round(v * 100);
      return { days, weights };
    },
    tournament,
    async setTournament(name, date) { await training.plans.setTournament(name, date); await d.onTournamentChanged?.(); return (await tournament())!; },
    async completeStep(kind) {
      const { sessionId, day } = await training.plans.today();
      const row = await db.get<{ item_results: string }>('SELECT item_results FROM training_sessions WHERE id = ?', [sessionId]);
      const done = new Set(json<unknown[]>(row?.item_results, []).map(String));
      if (done.has(kind)) return today(); // idempotent: finishing the same step twice changes nothing
      done.add(kind);
      const all = day.items.every((it) => done.has(ITEM_KIND[it.type]));
      if (all) await training.plans.complete(sessionId, [...done]);
      else await db.run('UPDATE training_sessions SET item_results = ? WHERE id = ?', [JSON.stringify([...done]), sessionId]);
      return today();
    },
  };
}

// ---------------------------------------------------------------------------------------------- analytics
/** Lichess-style move accuracy from the win-probability drop (0..100). */
export function moveAccuracy(deltaW: number): number {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * deltaW) - 3.1669));
}

export function createRealAnalytics(d: { db: Db; time: TimeSource; training: CoreTraining; notImplemented: NotImpl }): RealAnalyticsFacade {
  const { db, time, training } = d;
  const warRoom = async (days: number): Promise<WarRoomData> => {
    const since = new Date(time.nowMs() - days * 86_400_000).toISOString();
    const mine = await db.all<{ ply: number; phase: Phase | null; win_prob_drop: number | null; complexity_index: number | null; time_spent_ms: number | null; time_flag: TimeFlag; started_at: string; source: string; std: number }>(
      `SELECT m.ply, m.phase, m.win_prob_drop, m.complexity_index, m.time_spent_ms, m.time_flag, g.started_at, g.source, CASE WHEN ${STANDARD_START_SQL('g')} THEN 1 ELSE 0 END AS std
       FROM game_moves m JOIN games g ON g.id = m.game_id
       WHERE g.status = 'COMPLETED' AND g.analysis_status = 'DONE' AND m.side = g.player_color AND g.started_at >= ? AND m.win_prob_drop IS NOT NULL`, [since]);
    const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
    const phaseMatrix = (['OPENING', 'MIDDLEGAME', 'ENDGAME'] as Phase[]).map((phase) => {
      const ms = mine.filter((m) => m.phase === phase && m.complexity_index !== null);
      return { phase, quiet: avg(ms.filter((m) => m.complexity_index! < 50).map((m) => moveAccuracy(m.win_prob_drop!))),
        sharp: avg(ms.filter((m) => m.complexity_index! >= 50).map((m) => moveAccuracy(m.win_prob_drop!))) };
    });
    const jr = await db.all<{ mistake_tags: string; win_prob_drop: number | null }>(
      `SELECT j.mistake_tags, m.win_prob_drop FROM mistake_journal j LEFT JOIN game_moves m ON m.id = j.source_game_move_id WHERE j.created_at >= ?`, [since]);
    const pareto = new Map<string, { pointsLost: number; count: number }>();
    for (const r of jr) {
      for (const t of json<string[]>(r.mistake_tags, []).slice(0, 1)) {
        const e = pareto.get(t) ?? { pointsLost: 0, count: 0 };
        e.pointsLost += (r.win_prob_drop ?? 0) / 100; e.count++;
        pareto.set(t, e);
      }
    }
    const radar = await db.all<{ eco: string; name: string | null; e: number }>(
      `SELECT eco_code AS eco, MAX(opening_name) AS name, AVG(eval_at_move_15) AS e FROM games
       WHERE eco_code IS NOT NULL AND eval_at_move_15 IS NOT NULL AND ${STANDARD_START_SQL()} AND started_at >= ? GROUP BY eco_code ORDER BY COUNT(*) DESC LIMIT 8`, [since]);
    const buckets = [[1, 10], [11, 20], [21, 30], [31, 40], [41, 50], [51, 10_000]] as const;
    const stamina = buckets.map(([lo, hi]) => {
      // Move numbers only mean something for games from the standard start (audit M1).
      const acc = avg(mine.filter((m) => m.std === 1 && Math.ceil(m.ply / 2) >= lo && Math.ceil(m.ply / 2) <= hi).map((m) => moveAccuracy(m.win_prob_drop!)));
      return acc === null ? null : { moveBucket: hi > 1000 ? `${lo}+` : `${lo}–${hi}`, accuracy: acc };
    }).filter((x): x is { moveBucket: string; accuracy: number } => x !== null);
    const series = async (source: string) => (await db.all<{ recorded_at: string; rating: number }>(
      'SELECT recorded_at, rating FROM rating_history WHERE source = ? AND recorded_at >= ? ORDER BY recorded_at', [source, since]))
      .map((r) => ({ date: r.recorded_at.slice(0, 10), value: r.rating }));
    const byDay = new Map<string, number[]>();
    for (const m of mine) if (m.source.startsWith('IN_APP_')) { const k = m.started_at.slice(0, 10); byDay.set(k, [...(byDay.get(k) ?? []), moveAccuracy(m.win_prob_drop!)]); }
    const retention = (await db.all<{ d: string; pct: number }>(
      `SELECT substr(reviewed_at, 1, 10) AS d, 100.0 * AVG(is_correct) AS pct FROM srs_review_log WHERE was_first_try = 1 AND reviewed_at >= ? GROUP BY d ORDER BY d`, [since]))
      .map((r) => ({ date: r.d, value: Math.round(r.pct) }));
    const rep = await training.readiness.report(days);
    return {
      days, baselineDay: rep.baseline.inBaseline ? rep.baseline.day : null, phaseMatrix,
      pareto: [...pareto.entries()].map(([theme, v]) => ({ theme, pointsLost: Math.round(v.pointsLost * 10) / 10, count: v.count })).sort((a, b) => b.pointsLost - a.pointsLost).slice(0, 8),
      openingRadar: radar.map((r) => ({ eco: r.eco, name: r.name ?? r.eco, evalAt15: Math.round(r.e * 100) / 100 })),
      clockVsComplexity: mine.filter((m) => m.complexity_index !== null && m.time_spent_ms !== null).slice(-200)
        .map((m) => ({ complexity: m.complexity_index!, seconds: Math.round(m.time_spent_ms! / 1000), flag: m.time_flag })),
      stamina,
      trends: {
        retention, puzzleRating: await series('APP_PUZZLE'),
        sparringAccuracy: [...byDay.entries()].sort().map(([date, xs]) => ({ date, value: avg(xs)! })),
        lichessRating: await series('LICHESS_RAPID'),
      },
      kpis: rep.kpis.map((k) => ({ id: k.kpiId, label: KPI_SPECS[k.kpiId].label, current: k.value, target: k.target, unit: KPI_SPECS[k.kpiId].unit, better: KPI_SPECS[k.kpiId].direction })),
      // The takeback rate is 0 by definition, so on its own it would read as a perfect 100 for a brand-new player (PM-04).
      readiness: rep.readinessIndex === null || !rep.kpis.some((k) => k.kpiId !== 'BO-08' && k.value !== null) ? null : Math.round(rep.readinessIndex),
    };
  };
  return {
    warRoom,
    async selfReport(format) {
      const w = await warRoom(30);
      const date = time.nowIso().slice(0, 10);
      const mgA = await mg.weeklyAssessment(db, time);
      const egS = await eg.sparringSummary(db);
      const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
      const kpiRows = w.kpis.map((k) => [k.id, k.label, k.current === null ? '—' : `${k.current}${k.unit === '%' ? '%' : ` ${k.unit}`}`, k.target === null ? 'day 30' : String(k.target)]);
      const leakRows = w.pareto.map((p) => [p.theme, String(p.count), String(p.pointsLost)]);
      const phaseRows = w.phaseMatrix.map((r) => [r.phase.toLowerCase(), r.quiet === null ? '—' : `${r.quiet}%`, r.sharp === null ? '—' : `${r.sharp}%`]);
      if (format === 'pdf') {
        const blocks: PdfBlock[] = [
          { kind: 'h1', text: 'Grandmaster Forge — self-report' },
          { kind: 'small', text: `Generated ${date} on the phone from your own training data (last 30 days). Numbers are reported honestly; no app can promise results.` },
          { kind: 'p', text: `Readiness: ${w.readiness === null ? 'not measured yet' : `${w.readiness}/100`}${w.baselineDay !== null ? ` · baseline day ${w.baselineDay} of 30 (measuring, not judging)` : ''}` },
          { kind: 'h2', text: 'Targets (KPIs)' },
          { kind: 'table', header: ['KPI', 'Measure', 'Now', 'Target'], rows: kpiRows, widths: [1, 4, 1.5, 1.5] },
          { kind: 'h2', text: 'Biggest leaks (Root-Cause Pareto)' },
          ...(leakRows.length ? [{ kind: 'table' as const, header: ['Theme', 'Times', 'Points lost'], rows: leakRows, widths: [4, 1, 1.5] }] : [{ kind: 'p' as const, text: 'No analysed mistakes yet.' }]),
          { kind: 'h2', text: 'Accuracy by phase' },
          { kind: 'table', header: ['Phase', 'Quiet positions', 'Sharp positions'], rows: phaseRows },
          { kind: 'h2', text: 'Middlegame (this week)' },
          { kind: 'p', text: `${mgA.attempts} exercises · pass rate ${pct(mgA.passRate)} · blind accuracy ${pct(mgA.blindAccuracy)}${mgA.weakestPillar ? ` · weakest: ${mgA.weakestPillar.toLowerCase().replace(/_/g, ' ')}` : ''}${mgA.needsWork ? ' · flagged for extra middlegame work next week' : ''}` },
          { kind: 'h2', text: 'Endgame sparring' },
          { kind: 'p', text: `${egS.games} games · conversion ${pct(egS.conversionRate)}${egS.avgConversionMoves !== null ? ` (avg ${egS.avgConversionMoves} moves)` : ''} · fortress/hold ${pct(egS.fortressRate)} · 50-move incidents ${egS.fiftyMoveIncidents}` },
        ];
        return { fileName: `self-report-${date}.pdf`, mime: 'application/pdf', data: buildPdf(blocks, { title: 'Grandmaster Forge self-report', footer: `Grandmaster Forge self-report ${date}`, creationDate: new Date(time.nowMs()) }) };
      }
      const md = [
        '# Grandmaster Forge — self-report', '', `Generated: ${date}`, `Readiness: ${w.readiness === null ? 'not measured yet' : `${w.readiness}/100`}`, '',
        '## KPIs', ...w.kpis.map((k) => `- ${k.id} ${k.label}: ${k.current ?? '—'}${k.unit} (target ${k.target ?? '—'})`), '',
        '## Biggest leaks', ...(w.pareto.length ? w.pareto.map((p) => `- ${p.theme}: ${p.count} times`) : ['- No analysed mistakes yet.']), '',
        '## Middlegame (this week)', `- ${mgA.attempts} exercises, pass rate ${pct(mgA.passRate)}${mgA.needsWork ? ' (needs work)' : ''}`, '',
        '## Endgame sparring', `- ${egS.games} games, conversion ${pct(egS.conversionRate)}, hold ${pct(egS.fortressRate)}`,
      ].join('\n');
      return { fileName: `self-report-${date}.md`, mime: 'text/markdown', data: md };
    },
  };
}
