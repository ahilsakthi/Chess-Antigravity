// Post-game analysis pipeline (BRD §5.1 "completion queues background analysis", §3.1, §3.2, §3.4, §3.5, §3.6,
// FR-COACH-04/05/08/09). Runs for in-app games (GameCompletedHook) and for imported Lichess / OTB games.
//
// Per game: analyse every position at the ANALYSIS budget with MultiPV 2 (Lichess cloud eval first when online,
// on-device engine otherwise) → per-move eval / best move / ΔW / tier / PCI / time flag / phase → phase ACPLs,
// eval at move 15, clock reserve → 4-layer autopsy for every player move with ΔW ≥ 7 % (not near-equal) →
// Mistake Journal item → Root-Cause links → Opening Debrief → analysis_status DONE.
//
// Evaluation convention (shared/types.ts EVAL_CONVENTION): game_moves.eval_before_cp / eval_after_cp are centipawns
// from the MOVER's perspective; games.eval_at_move_15 is PAWNS from the PLAYER's perspective.
//
// Fair play / CPU: only COMPLETED games are analysed, and a run yields (status back to PENDING) as soon as a game
// becomes ACTIVE, so the analysis never competes with a live game's engine and never touches a live position.
import type { Db, IdSource, TimeSource } from '../shared/platform';
import { cryptoIds, systemTime } from '../shared/platform';
import type { AnalysisProvider, AutopsyInput, AutopsyOutput, TablebasePort } from '../shared/ports';
import type { AnalysisResult, MistakeTier, Phase, SearchLimits, TimeControl, TimeFlag } from '../shared/types';
import { CP_CLAMP, classifyMove, computePci, isNearEqual, lineCp, timeFlag, winProb } from '../domain/complexityIndex';
import { detectPhase, positionFromFen, uciLineToSan } from '../domain/featureExtractor';
import { applyRootCauses, findRootCauses, type MoveRecord as RootMove } from '../domain/rootCause';
import { GamesRepo, type GameRecord } from '../data/repositories/gamesRepo';
import { MovesRepo, type MoveRecord } from '../data/repositories/movesRepo';
import { AuditLogRepo } from '../data/repositories/auditLogRepo';
import { MATE_LOST_NON_WINNING_CP } from './coachService';
import type { CreateJournalInput } from '../domain/journal';
import { isStandardStart, isMiddlegameWindowBlunder } from '../domain/startPosition';
import { tablebaseWinToLoss } from './tablebaseRule';

/** ΔW threshold for autopsy + journal (BRD §3.1, D-15: the same 7 % everywhere). */
export const PIPELINE_DELTA_W_THRESHOLD = 7;
/** Shallow search depth for PCI volatility (§3.2 spec d=8; capped by the budget depth). */
export const PCI_SHALLOW_DEPTH = 8;
const FLAGGED: readonly MistakeTier[] = ['INACCURACY', 'MISTAKE', 'BLUNDER'];

/** Narrow ports so tests (and the real services) can plug in CoachService / TrainingServices. */
export interface PipelineCoach {
  autopsy(input: AutopsyInput): Promise<AutopsyOutput>;
  saveAutopsy(gameMoveId: string, out: AutopsyOutput): Promise<string>;
}
export interface PipelineJournal { createFromMove(i: CreateJournalInput): Promise<string | null>; }
export interface PipelineDebrief { debrief(gameId: string): Promise<unknown>; }
export interface CloudEvalPort { evaluate(fen: string, opts?: { multiPv?: number }): Promise<AnalysisResult | null>; }

export interface AnalysisPipelineDeps {
  db: Db;
  analysis: AnalysisProvider;
  coach: PipelineCoach;
  journal: PipelineJournal;
  debrief?: PipelineDebrief;
  /** ANALYSIS budget (DeviceBudgets.perMode.ANALYSIS); read once per game. */
  budget?: () => Promise<SearchLimits | undefined> | SearchLimits | undefined;
  /** Lichess cloud eval, tried first when `isOnline()` is true. */
  cloud?: CloudEvalPort | null;
  isOnline?: () => Promise<boolean>;
  /** BRD §3.1: a tablebase win dropped into a loss is a Blunder (<= 7 pieces, cached or live answer; none offline). */
  tablebase?: TablebasePort | null;
  progress?: (p: { gameId: string; done: number; total: number }) => void | Promise<void>;
  time?: TimeSource;
  ids?: IdSource;
}

export type PipelineOutcome = 'DONE' | 'FAILED' | 'YIELDED' | 'SKIPPED';

export interface PipelineReport {
  gameId: string;
  outcome: PipelineOutcome;
  analysedPositions: number;
  cloudPositions: number;
  autopsies: number;
  journalItems: number;
  rootCauses: number;
  error?: string;
}

/** PROPOSED default when no benchmark budget exists yet. */
export const DEFAULT_ANALYSIS_BUDGET: SearchLimits = { depth: 18, movetimeMs: 3000 };

class YieldSignal extends Error { constructor() { super('analysis yielded to a live game'); } }

/** Classical / Rapid split for the §3.2 time flags: 60+ min base = Classical; estimated duration ≥ 8 min = Rapid. */
export function timeFlagKind(tc: TimeControl): 'CLASSICAL' | 'RAPID' | 'OTHER' {
  if (tc.initialSec >= 3600) return 'CLASSICAL';
  if (tc.initialSec + 40 * tc.incrementSec >= 480) return 'RAPID';
  return 'OTHER';
}

interface PositionEval {
  analysis: AnalysisResult | null; // null for terminal positions
  /** Side-to-move centipawns (clamped, mate = ±1000). */
  stmCp: number;
  terminal: 'CHECKMATE' | 'DRAWN' | null;
  shallow: AnalysisResult | null;
}

export class AnalysisPipeline {
  private readonly time: TimeSource;
  private readonly ids: IdSource;
  private readonly games: GamesRepo;
  private readonly moves: MovesRepo;
  private readonly audit: AuditLogRepo;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: AnalysisPipelineDeps) {
    this.time = deps.time ?? systemTime;
    this.ids = deps.ids ?? cryptoIds;
    this.games = new GamesRepo(deps.db);
    this.moves = new MovesRepo(deps.db);
    this.audit = new AuditLogRepo(deps.db);
  }

  /** GameCompletedHook target. Runs serially; callers that must not block (gameService) should not await it. */
  onGameCompleted(gameId: string): Promise<PipelineReport> {
    return this.enqueue(() => this.analyseGame(gameId));
  }

  /** Imported (Lichess / OTB) games and leftovers from a killed run: every COMPLETED game still PENDING/RUNNING. */
  async analysePending(limit = 50): Promise<PipelineReport[]> {
    const rows = await this.deps.db.all<{ id: string }>(
      `SELECT id FROM games WHERE status = 'COMPLETED' AND analysis_status IN ('PENDING','RUNNING')
       ORDER BY COALESCE(completed_at, started_at) DESC LIMIT ?`, [limit]);
    const out: PipelineReport[] = [];
    for (const r of rows) {
      const rep = await this.onGameCompleted(r.id);
      out.push(rep);
      if (rep.outcome === 'YIELDED') break;
    }
    return out;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async liveGameActive(): Promise<boolean> {
    return !!(await this.deps.db.get("SELECT id FROM games WHERE status = 'ACTIVE'"));
  }

  async analyseGame(gameId: string): Promise<PipelineReport> {
    const report: PipelineReport = { gameId, outcome: 'SKIPPED', analysedPositions: 0, cloudPositions: 0, autopsies: 0, journalItems: 0, rootCauses: 0 };
    const g = await this.games.getById(gameId);
    if (!g || g.status !== 'COMPLETED' || g.analysisStatus === 'DONE') return report;
    if (await this.liveGameActive()) { report.outcome = 'YIELDED'; return report; }
    await this.games.setAnalysisStatus(gameId, 'RUNNING');
    try {
      await this.run(g, report);
      await this.games.setAnalysisStatus(gameId, 'DONE');
      report.outcome = 'DONE';
    } catch (e) {
      if (e instanceof YieldSignal) {
        await this.games.setAnalysisStatus(gameId, 'PENDING');
        report.outcome = 'YIELDED';
        return report;
      }
      report.outcome = 'FAILED';
      report.error = e instanceof Error ? e.message : String(e);
      await this.games.setAnalysisStatus(gameId, 'FAILED');
      try { await this.audit.insert(this.ids.newId(), 'ANALYSIS_FAILED', { gameId, error: report.error }, this.time.nowIso()); } catch { /* ignore */ }
    }
    return report;
  }

  // ------------------------------------------------------------------------------------------ internals

  private async run(g: GameRecord, report: PipelineReport): Promise<void> {
    const moves = await this.moves.listByGame(g.id);
    if (moves.length === 0) return;
    const budget = { ...DEFAULT_ANALYSIS_BUDGET, ...((await this.deps.budget?.()) ?? {}) };
    const deep: SearchLimits = { ...budget, multiPv: 2 };
    const shallow: SearchLimits = { depth: Math.min(PCI_SHALLOW_DEPTH, budget.depth ?? PCI_SHALLOW_DEPTH), multiPv: 1 };
    const fens = [g.startingFen, ...moves.map((m) => m.fenAfter)];
    const online = this.deps.cloud && this.deps.isOnline ? await this.deps.isOnline().catch(() => false) : false;

    // 1. Evaluate every position once (both sides): needed for ΔW, PCI spikes (root cause) and eval at move 15.
    const evals: PositionEval[] = [];
    for (let i = 0; i < fens.length; i++) {
      if (await this.liveGameActive()) throw new YieldSignal();
      evals.push(await this.evaluate(fens[i]!, deep, shallow, online, report));
      await this.deps.progress?.({ gameId: g.id, done: i + 1, total: fens.length });
    }

    // 2. Per-move analysis.
    const kind = timeFlagKind(g.timeControl);
    const root: RootMove[] = [];
    const flagged: Array<{ m: MoveRecord; tier: MistakeTier; dw: number; phase: Phase; before: PositionEval; after: PositionEval }> = [];
    const perPhase: Record<Phase, number[]> = { OPENING: [], MIDDLEGAME: [], ENDGAME: [] };
    let middlegameBlunders = 0;
    await this.deps.db.transaction(async () => {
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i]!;
        const before = evals[i]!, after = evals[i + 1]!;
        const lines = before.analysis?.lines ?? [];
        const pv1 = lines[0];
        const cpBest = before.stmCp;
        const bestUci = pv1?.moves[0] ?? null;
        const matched = lines.find((l) => l.moves[0] === m.uci);
        const cpPlayed = after.terminal === 'CHECKMATE' ? CP_CLAMP
          : matched ? lineCp(matched) : -after.stmCp;
        const mateLost = !!pv1 && pv1.mate !== null && pv1.mate > 0 && cpPlayed < MATE_LOST_NON_WINNING_CP && after.terminal !== 'CHECKMATE';
        const tbLoss = after.terminal === null && await tablebaseWinToLoss(this.deps.tablebase, m.fenBefore, m.fenAfter);
        const { deltaW, tier: rawTier } = classifyMove({ cpBestBefore: cpBest, cpPlayedAfter: cpPlayed, mateLost, tablebaseWinToLoss: tbLoss });
        const pv2 = lines[1];
        const band = pv2 ? isNearEqual(cpBest, lineCp(pv2)) : false;
        const nearEqual = band && ((matched !== undefined && matched.multipv <= 2) || deltaW < 3);
        const tier: MistakeTier = nearEqual && !tbLoss && FLAGGED.includes(rawTier) ? 'GOOD' : rawTier;
        const phase = detectPhase(m.fenBefore);
        let pci: number | null = null;
        if (before.analysis && before.shallow) {
          try { pci = computePci(m.fenBefore, { shallow: before.shallow, deep: before.analysis }).pci; } catch { pci = null; }
        }
        const isPlayer = m.side === g.playerColor;
        const flag: TimeFlag = isPlayer && pci !== null && m.timeSpentMs !== null ? timeFlag(pci, m.timeSpentMs, kind) : 'NORMAL';
        const dw = Math.round(deltaW * 10) / 10;
        const cpl = Math.max(0, Math.round(cpBest - cpPlayed));
        await this.moves.setAnalysis(m.id, {
          evalBeforeCp: Math.round(cpBest), evalAfterCp: Math.round(cpPlayed),
          bestMoveUci: bestUci, bestMoveSan: bestUci ? (uciLineToSan(m.fenBefore, [bestUci])[0] ?? null) : null,
          analysisDepth: before.analysis?.depth ?? after.analysis?.depth ?? null,
          winProbDrop: dw, cpl, isNearEqual: nearEqual, complexityIndex: pci, mistakeTier: tier, timeFlag: flag, phase,
        });
        root.push({
          id: m.id, ply: m.ply, side: m.side, fenBefore: m.fenBefore, uci: m.uci, san: m.san, deltaW: dw,
          winProbBefore: winProb(cpBest), winProbAfter: winProb(cpPlayed), pci,
        });
        if (isPlayer) {
          perPhase[phase].push(Math.min(cpl, CP_CLAMP));
          if (isMiddlegameWindowBlunder(phase, tier, m.fenBefore)) middlegameBlunders++; // BO-03: Moves 13-35
          if (FLAGGED.includes(tier) && (dw >= PIPELINE_DELTA_W_THRESHOLD || tier === 'BLUNDER') && bestUci)
            flagged.push({ m, tier, dw, phase, before, after });
        }
      }
      // 3. Game summary: phase ACPLs, eval at move 15 (pawns, player's view), clock reserve after his 15th move.
      const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
      const e15 = evals[30];
      let evalAtMove15: number | null = null;
      // Only from the standard start: after a set-up position (bridge, endgames, banded modes, FEN imports) ply 30 is not "move 15".
      const standardStart = isStandardStart(g.startingFen);
      if (standardStart && moves.length >= 30 && e15) {
        const stmIsPlayer = (fens[30]!.split(' ')[1] === 'w' ? 'WHITE' : 'BLACK') === g.playerColor;
        evalAtMove15 = Math.round(((stmIsPlayer ? e15.stmCp : -e15.stmCp) / 100) * 100) / 100;
      }
      const mine = moves.filter((m) => m.side === g.playerColor);
      const m15 = mine[14];
      const clockReservePctMove15 = standardStart && m15 && m15.clockRemainingMs !== null && g.timeControl.initialSec > 0
        ? Math.round(Math.max(0, Math.min(100, (m15.clockRemainingMs / (g.timeControl.initialSec * 1000)) * 100)) * 10) / 10
        : null;
      await this.games.setAnalysisSummary(g.id, {
        openingAcpl: avg(perPhase.OPENING), middlegameAcpl: avg(perPhase.MIDDLEGAME), endgameAcpl: avg(perPhase.ENDGAME),
        middlegameBlunders, evalAtMove15, clockReservePctMove15,
      });
    });

    // 4. Autopsy + Mistake Journal for every flagged player move (ΔW ≥ 7 %, not a near-equal judgment call).
    for (const f of flagged) {
      if (await this.liveGameActive()) throw new YieldSignal();
      const existing = await this.deps.db.get<{ id: string; tactical_motifs: string }>(
        'SELECT id, tactical_motifs FROM coaching_autopsies WHERE game_move_id = ?', [f.m.id]);
      let autopsyId: string | null = existing?.id ?? null;
      let motifs: string[] = existing ? safeJson(existing.tactical_motifs) : [];
      if (!existing) {
        const out = await this.deps.coach.autopsy({
          fenBefore: f.m.fenBefore, playedUci: f.m.uci, moverColor: f.m.side, phase: f.phase,
          ...(f.before.analysis ? { analysisBefore: f.before.analysis } : {}),
          ...(f.after.analysis ? { analysisAfter: f.after.analysis } : {}),
        });
        autopsyId = await this.deps.coach.saveAutopsy(f.m.id, out);
        motifs = out.factSheet.tactical_motifs_allowed;
        report.autopsies++;
      }
      const best = f.before.analysis!.lines[0]!.moves[0]!;
      const jid = await this.deps.journal.createFromMove({
        sourceGameMoveId: f.m.id, fen: f.m.fenBefore, playerColor: f.m.side, tier: f.tier, winProbDrop: f.dw,
        bestLineUci: [best], tags: motifs, phase: f.phase, autopsyId,
      });
      if (jid) report.journalItems++;
    }

    // 5. Root-Cause Backtracker (§3.5).
    const links = findRootCauses(root, g.playerColor);
    if (links.length) await applyRootCauses(this.deps.db, links);
    report.rootCauses = links.length;

    // 6. Opening Debrief (§3.6): repertoire_exit_ply / repertoire_exit_by.
    if (this.deps.debrief) {
      try { await this.deps.debrief.debrief(g.id); } catch (e) {
        await this.audit.insert(this.ids.newId(), 'OPENING_DEBRIEF_FAILED', { gameId: g.id, error: e instanceof Error ? e.message : String(e) }, this.time.nowIso());
      }
    }
  }

  private async evaluate(fen: string, deep: SearchLimits, shallow: SearchLimits, online: boolean, report: PipelineReport): Promise<PositionEval> {
    const pos = positionFromFen(fen);
    if (pos.isCheckmate()) return { analysis: null, stmCp: -CP_CLAMP, terminal: 'CHECKMATE', shallow: null };
    if (pos.isStalemate() || pos.isInsufficientMaterial()) return { analysis: null, stmCp: 0, terminal: 'DRAWN', shallow: null };
    const legal = [...pos.allDests().values()].reduce((n, s) => n + s.size(), 0);
    let analysis: AnalysisResult | null = null;
    if (online && this.deps.cloud) {
      try {
        const c = await this.deps.cloud.evaluate(fen, { multiPv: 2 });
        if (c && c.lines.length > 0 && (c.lines.length >= 2 || legal < 2)) { analysis = c; report.cloudPositions++; }
      } catch { analysis = null; }
    }
    if (!analysis) analysis = await this.deps.analysis.analyse(fen, deep);
    report.analysedPositions++;
    const sh = await this.deps.analysis.analyse(fen, shallow);
    const pv1 = analysis.lines[0];
    return { analysis, stmCp: pv1 ? lineCp(pv1) : 0, terminal: null, shallow: sh };
  }
}

function safeJson(text: string): string[] {
  try { const v = JSON.parse(text) as unknown; return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
}

