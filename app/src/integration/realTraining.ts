// Real adapters for the UI's training / plans / analytics contracts over TRAINING's domain modules.
// Methods without a backend throw the injected NotImplementedError (never fake data).
import type { Db, IdSource, TimeSource } from '../shared/platform';
import type { Color, DeviceBudgets, MistakeTier, Phase, TimeFlag } from '../shared/types';
import type { TablebasePort } from '../shared/ports';
import * as cal from '../domain/calibration';
import * as wp from '../domain/woodpecker';
import * as plan from '../domain/planGenerator';
import { KPI_SPECS } from '../domain/readinessEngine';
import { getWeeklyPlan } from '../domain/planGenerator';
import { getNode, type SrsSession, type SessionItem } from '../domain/srsScheduler';
import { detectPhase, uciLineToSan } from '../domain/featureExtractor';
import { playUci } from '../domain/drawRules';
import type { TrainingServices as CoreTraining } from '../services/trainingServices';
import type {
  AnalyticsService, ArsenalSummary, CalibrationStatus, JournalItem, PlansService, Puzzle, SessionStepKind, SrsCard,
  TodayPlan, Tournament, TrainingServices, WarRoomData, WoodpeckerState, RouteName,
} from '../ui/services';

type NotImpl = (method: string, why: string) => Error;
const turnOf = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'BLACK' : 'WHITE');
const fullmove = (fen: string) => Number(fen.split(' ')[5] ?? '1') || 1;
const json = <T>(t: unknown, fb: T): T => { try { return t == null ? fb : (JSON.parse(String(t)) as T); } catch { return fb; } };

function toPuzzle(p: wp.PuzzleRow, blindThreshold: number): Puzzle {
  const moves = json<string[]>(p.moves_uci, []);
  const fen = moves[0] ? playUci(p.fen, moves[0]) : p.fen;
  return { id: p.puzzle_id, fen, rating: p.rating, themes: json<string[]>(p.themes, []), playerColor: turnOf(fen), blind: wp.isBlindPuzzle(p.rating, blindThreshold) };
}

/** The Tactics/Calibration UI submits the player's first move only: grade it on that move (see hand-off report). */
function expandFirstMove(p: wp.PuzzleRow, submitted: string[]): string[] {
  const solution = json<string[]>(p.moves_uci, []).slice(1);
  if (submitted.length > 0 && submitted.length < solution.length && submitted.every((u, i) => u === solution[i])) return solution;
  return submitted;
}

export interface RealTrainingDeps {
  db: Db; time: TimeSource; ids: IdSource; training: CoreTraining; tablebase: TablebasePort;
  isOnline(): Promise<boolean>;
  runBenchmark(): Promise<DeviceBudgets>;
  budgets(): DeviceBudgets | undefined;
  onCalibrationChanged(): Promise<void>;
  notImplemented: NotImpl;
}

export function createRealTraining(d: RealTrainingDeps): TrainingServices {
  const { db, time, ids, training } = d;
  let session: SrsSession | null = null;
  const puzzleMode = new Map<string, 'LADDER' | 'WARMUP' | 'FAILED_SET'>();

  const openRun = () => db.get<cal.CalibrationRunRow>('SELECT * FROM calibration_runs WHERE completed_at IS NULL ORDER BY rowid DESC LIMIT 1');
  const latestRun = () => db.get<cal.CalibrationRunRow>('SELECT * FROM calibration_runs ORDER BY rowid DESC LIMIT 1');
  const puzzleRow = (id: string) => db.get<wp.PuzzleRow>('SELECT * FROM puzzles WHERE puzzle_id = ?', [id]);
  const blindThreshold = async () => (await cal.readSettings(db)).blind_submission_threshold;

  const status = async (): Promise<CalibrationStatus> => {
    const p = await cal.ensureProfile(db, time);
    const run = (await openRun()) ?? (await latestRun());
    let played = 0;
    for (const gid of json<string[]>(run?.assessment_game_ids, [])) {
      if (await db.get("SELECT 1 FROM games WHERE id = ? AND status = 'COMPLETED'", [gid])) played++;
    }
    const b = d.budgets();
    return {
      benchmarkDone: !!b, ...(b ? { budgets: b } : {}), assessmentGamesPlayed: played,
      assessmentGamesRequired: cal.DEFAULT_PROTOCOL.assessmentGames, puzzleTestDone: run?.puzzle_test_score != null,
      calibratedRating: p.calibrated_rating, puzzleRating: p.calibrated_puzzle_rating, baselineStartedAt: p.baseline_started_at,
      seedRating: p.reported_lichess_rapid ?? cal.SEED_LICHESS_RAPID,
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
    return {
      setId: set.id, size, cycle: cyc?.cycle_number ?? 0, cycleDays: cyc?.target_duration_days ?? set.initial_cycle_days,
      solved: cyc?.solved_correct ?? 0, cooldownUntil: set.cooldown_until, locked: !!set.locked_at, overrideAllowed: true,
    };
  };

  return {
    calibration: {
      status,
      async runBenchmark() { return d.runBenchmark(); },
      async start(type) {
        const open = await openRun();
        if (!open || open.run_type !== type) await training.calibration.start(type);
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
        const run = (await openRun())?.id ?? (await training.calibration.start('INITIAL'));
        const graded: cal.PuzzleTestAnswer[] = [];
        for (const a of answers) {
          const p = await puzzleRow(a.puzzleId);
          if (!p) continue;
          const sub = expandFirstMove(p, [a.uci]);
          graded.push({ puzzleId: p.puzzle_id, puzzleRating: p.rating, correct: wp.gradePuzzleLine(p.fen, json<string[]>(p.moves_uci, []), sub).correct, submittedMoves: [a.uci], timeSpentMs: a.timeMs });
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
        const out = [];
        for (const r of rows) {
          const m = r.repertoire_exit_ply ? await db.get<{ san: string }>('SELECT san FROM game_moves WHERE game_id = ? AND ply = ?', [r.id, r.repertoire_exit_ply]) : undefined;
          out.push({ gameId: r.id, exitPly: r.repertoire_exit_ply, deviatedBy: r.repertoire_exit_by, ...(m ? { playedSan: m.san } : {}) });
        }
        return out;
      },
      async lineTestOptions() { throw d.notImplemented('training.openings.lineTestOptions', 'Line-Test presets are not built from the repertoire yet'); },
      async noveltyScan() { throw d.notImplemented('training.openings.noveltyScan', 'no novelty-scan module exists yet'); },
    },
    scouting: {
      async buildDossier(i) {
        if (!i.pgnText) throw new Error('Downloading an opponent\'s Lichess games is not available yet: paste their games as PGN instead.');
        const dz = await training.scouting.buildDossier({ opponentName: i.opponentName, lichessUsername: i.lichessUsername ?? null, pgnText: i.pgnText });
        const summary = [
          `${dz.gamesAnalyzed} games analysed.`,
          ...dz.weakestLines.map((w) => `As ${w.opponentColor === 'WHITE' ? 'White' : 'Black'} they score ${Math.round(w.opponentScorePct)}% after ${w.sanLine.join(' ')} (${w.games} games).`),
        ];
        return { id: dz.id, opponentName: dz.opponentName, summary, drillCount: dz.killPrep.length, minutes: dz.killPrep.reduce((n, k) => n + k.minutes, 0) };
      },
    },
    middlegame: {
      async list() { throw d.notImplemented('training.middlegame.list', 'no middlegame exercise service exists yet (content is still being built)'); },
      async submit() { throw d.notImplemented('training.middlegame.submit', 'no middlegame exercise grading exists yet'); },
      async pillars() { throw d.notImplemented('training.middlegame.pillars', 'no middlegame progress service exists yet'); },
    },
    tactics: {
      async nextPuzzle(mode) {
        let row: wp.PuzzleRow | undefined;
        if (mode === 'LADDER') row = await training.tactics.nextLadder();
        else if (mode === 'WARMUP') row = (await training.tactics.nextMotif())?.puzzle;
        else {
          const f = (await training.tactics.failedPuzzles())[0];
          row = f ? await puzzleRow(f.puzzle_id) : undefined;
        }
        if (!row) return null;
        puzzleMode.set(row.puzzle_id, mode === 'FAILED' ? 'FAILED_SET' : mode);
        return toPuzzle(row, await blindThreshold());
      },
      async submit(puzzleId, uciLine, timeMs) {
        const p = await puzzleRow(puzzleId);
        if (!p) throw new Error('Unknown puzzle');
        const r = await training.tactics.submit({ puzzleId, mode: puzzleMode.get(puzzleId) ?? 'LADDER', submittedMoves: expandFirstMove(p, uciLine), timeSpentMs: timeMs });
        const moves = json<string[]>(p.moves_uci, []);
        const start = moves[0] ? playUci(p.fen, moves[0]) : p.fen;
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
      async curriculum() { throw d.notImplemented('training.endgames.curriculum', 'endgame lessons are not loaded into the app database yet (no content seeding)'); },
      async probe(fen) {
        if (!(await d.isOnline())) return null;
        const r = await d.tablebase.probe(fen, { interactive: true });
        return r ? { wdl: r.wdl, dtz: r.dtz, category: r.category, bestSan: uciLineToSan(fen, r.bestMoves.slice(0, 1)) } : null;
      },
      async decompositionNext() { throw d.notImplemented('training.endgames.decompositionNext', 'no endgame decomposition module exists yet'); },
    },
  };
}

// ---------------------------------------------------------------------------------------------- plans
const FOCUS_ROUTE: Record<plan.PlanModule, RouteName> = { OPENING: 'openings', MIDDLEGAME: 'middlegame', TACTICS: 'tactics', ENDGAME: 'endgames', STAMINA: 'play' };
const FOCUS_LABEL: Record<plan.PlanModule, string> = { OPENING: 'Openings', MIDDLEGAME: 'Middlegame', TACTICS: 'Tactics', ENDGAME: 'Endgames', STAMINA: 'Stamina' };
const ITEM_KIND: Record<plan.SessionItemType, SessionStepKind> = { WARMUP: 'WARMUP', FOCUSED_MODULE: 'FOCUS', SPARRING: 'SPARRING', REVIEW: 'REVIEW' };
const ITEM_TITLE: Record<SessionStepKind, string> = { WARMUP: 'Tactics warm-up', FOCUS: 'Focus module', SPARRING: 'Sparring game', REVIEW: 'Review & Mistake Journal' };

export function createRealPlans(d: { db: Db; time: TimeSource; ids: IdSource; training: CoreTraining }): PlansService {
  const { db, time, training } = d;
  const today = async (): Promise<TodayPlan> => {
    const { sessionId, day } = await training.plans.today();
    const row = await db.get<{ item_results: string }>('SELECT item_results FROM training_sessions WHERE id = ?', [sessionId]);
    const done = new Set(json<unknown[]>(row?.item_results, []).map(String));
    const steps = day.items.map((it) => {
      const kind = ITEM_KIND[it.type];
      const target: RouteName = kind === 'WARMUP' ? 'tactics' : kind === 'SPARRING' ? 'play' : kind === 'REVIEW' ? 'review' : day.focus ? FOCUS_ROUTE[day.focus] : 'openings';
      const title = kind === 'FOCUS' && day.focus ? `${FOCUS_LABEL[day.focus]} (${it.module.replace(/_/g, ' ').toLowerCase()})` : ITEM_TITLE[kind];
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
    async setTournament(name, date) { await training.plans.setTournament(name, date); return (await tournament())!; },
    async completeStep(kind) {
      const { sessionId, day } = await training.plans.today();
      const row = await db.get<{ item_results: string }>('SELECT item_results FROM training_sessions WHERE id = ?', [sessionId]);
      const done = new Set(json<unknown[]>(row?.item_results, []).map(String));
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

export function createRealAnalytics(d: { db: Db; time: TimeSource; training: CoreTraining; notImplemented: NotImpl }): AnalyticsService {
  const { db, time, training } = d;
  const warRoom = async (days: number): Promise<WarRoomData> => {
    const since = new Date(time.nowMs() - days * 86_400_000).toISOString();
    const mine = await db.all<{ ply: number; phase: Phase | null; win_prob_drop: number | null; complexity_index: number | null; time_spent_ms: number | null; time_flag: TimeFlag; started_at: string; source: string }>(
      `SELECT m.ply, m.phase, m.win_prob_drop, m.complexity_index, m.time_spent_ms, m.time_flag, g.started_at, g.source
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
       WHERE eco_code IS NOT NULL AND eval_at_move_15 IS NOT NULL AND started_at >= ? GROUP BY eco_code ORDER BY COUNT(*) DESC LIMIT 8`, [since]);
    const buckets = [[1, 10], [11, 20], [21, 30], [31, 40], [41, 50], [51, 10_000]] as const;
    const stamina = buckets.map(([lo, hi]) => {
      const acc = avg(mine.filter((m) => Math.ceil(m.ply / 2) >= lo && Math.ceil(m.ply / 2) <= hi).map((m) => moveAccuracy(m.win_prob_drop!)));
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
      readiness: rep.readinessIndex === null ? 0 : Math.round(rep.readinessIndex),
    };
  };
  return {
    warRoom,
    async selfReport(format) {
      if (format === 'pdf') throw d.notImplemented('analytics.selfReport(pdf)', 'no on-device PDF renderer is bundled; export Markdown instead');
      const w = await warRoom(30);
      const md = [
        '# Grandmaster Forge — self-report', '', `Generated: ${time.nowIso().slice(0, 10)}`, `Readiness: ${w.readiness}/100`, '',
        '## KPIs', ...w.kpis.map((k) => `- ${k.id} ${k.label}: ${k.current ?? '—'}${k.unit} (target ${k.target ?? '—'})`), '',
        '## Biggest leaks', ...(w.pareto.length ? w.pareto.map((p) => `- ${p.theme}: ${p.count} times`) : ['- No analysed mistakes yet.']),
      ].join('\n');
      return { fileName: `self-report-${time.nowIso().slice(0, 10)}.md`, mime: 'text/markdown', data: md };
    },
  };
}
