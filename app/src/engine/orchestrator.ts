// Engine move selection for every engine profile (BRD Pillar 1, §3.3, §3.9, FR-PLAY-01..05).
//
// Stockfish 19 UCI options actually available (verified against `uci` output of SF19 lite WASM):
//   Threads, Hash, Clear Hash, Ponder, MultiPV, Skill Level, Move Overhead, nodestime,
//   UCI_Chess960, UCI_LimitStrength, UCI_Elo (min 1320, max 3190), UCI_ShowWDL, EvalFile.
// There is NO Contempt option and NO positional/style option. Consequently:
//   - Draw avoidance is done here (§3.9), not by the engine.
//   - "Boa (Stockfish)" = full-strength Stockfish with MultiPV 3 plus a selection policy in this
//     file that prefers quiet moves (no capture, no check) within BOA_MARGIN_CP of the best move —
//     a squeeze/prophylaxis heuristic, not an engine setting. Labelled "Boa (Stockfish)" by the UI.
//   - UCI_Elo below 1320 cannot be expressed: caps are clamped to [1320, 3190] (effectiveUciElo).
import type { Position } from 'chessops/chess';
import { normalizeMove } from 'chessops/chess';
import { parseUci } from 'chessops/util';
import type {
  EngineMoveProvider, ExplorerPort, Lc0Port, ExplorerResult, MoveDecision, MoveRequest, TablebasePort, TablebaseResult,
} from '../shared/ports';
import type { DeviceBudgets, GameMode, SearchLimits } from '../shared/types';
import { computePci, lineCp, winProb } from '../domain/complexityIndex';
import { fenOf, isDeadPosition, keyOf, legalMove, legalUcis, positionFromFen } from '../domain/drawRules';
import type { EngineOptions, OptionedEngine } from './engineBridge';
import type { EngineAnalysis } from './uciEngine';

export const SF_MIN_UCI_ELO = 1320;
export const SF_MAX_UCI_ELO = 3190;

/** Lc0Port moved to shared/ports.ts; re-exported for existing importers. */
export type { Lc0Port } from '../shared/ports';

export interface NightmareConfig {
  k: number; soundCp: number; soundWinPct: number;
  pciShallow: number; pciDeep: number; trapShallow: number; trapDeep: number;
  weights: { pci: number; trap: number; human: number; cpLoss: number };
}

export interface OrchestratorConfig {
  /** §3.9 (proposed 50 / 20). */
  drawAvoidance: { minEvalCp: number; maxSacrificeCp: number };
  drawAvoidanceProfiles: MoveRequest['profile'][];
  /** §3.9 interactive tablebase timeout (proposed 1.5 s). */
  tablebaseTimeoutMs: number;
  tablebaseMaxPieces: number;
  /** Explorer lookups for Nightmare's H_i are raced with this timeout too (never block play). */
  explorerTimeoutMs: number;
  explorerMinSamples: number;
  /** Calibrated rating (D-01 seed 1608) used when a request has no strengthCap. */
  playerRating: number;
  /** PROPOSED: Club+ default cap = player + 500 Elo when no strengthCap is given (D-27; matches the adaptive START_OFFSET). */
  clubPlusMarginElo: number;
  /** PROPOSED: Boa (Stockfish) quiet-move window. */
  boaMarginCp: number;
  /** PROPOSED: never spend more than remainingMs / this per move. */
  clockFraction: number;
  nightmare: NightmareConfig;
}

export const DEFAULT_ORCHESTRATOR_CONFIG: OrchestratorConfig = {
  drawAvoidance: { minEvalCp: 50, maxSacrificeCp: 20 },
  drawAvoidanceProfiles: ['LADDER_CLUB_PLUS', 'LADDER_MASTER', 'LADDER_HARD_APEX'],
  tablebaseTimeoutMs: 1500,
  tablebaseMaxPieces: 7,
  explorerTimeoutMs: 1500,
  explorerMinSamples: 20,
  playerRating: 1608,
  clubPlusMarginElo: 500,
  boaMarginCp: 15,
  clockFraction: 30,
  nightmare: {
    k: 5, soundCp: 25, soundWinPct: 2.5,
    pciShallow: 8, pciDeep: 20, trapShallow: 6, trapDeep: 18,
    weights: { pci: 0.45, trap: 0.35, human: 0.2, cpLoss: 0.8 },
  },
};

/** PROPOSED defaults used when DeviceBudgets has no entry for a mode. */
export const DEFAULT_MODE_BUDGET: SearchLimits = { movetimeMs: 2000, depth: 22 };
export const DEFAULT_NIGHTMARE_BUDGET: SearchLimits = { movetimeMs: 10000, depth: 20 };
/** PROPOSED Master budget ceiling ("titled strength, modest budget"; D-27 raised 1000 ms to 1500 ms). */
export const MASTER_CEILING: SearchLimits = { movetimeMs: 1500, depth: 16 };
/** PROPOSED ceiling for strength-limited searches (UCI_LimitStrength plays on time; D-27 raised 1000 ms to 2000 ms:
 *  UCI_Elo is calibrated on long searches, so a 1 s search plays below its label). */
export const LIMITED_CEILING_MS = 2000;
/** Used for a non-finite cap (corrupt data): strong, never the 1320 minimum. */
const FALLBACK_UCI_ELO = 2000;
/** Lichess Explorer rating buckets. */
export const EXPLORER_RATING_BANDS = [400, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500];

export function effectiveUciElo(cap: number): number {
  if (!Number.isFinite(cap)) return FALLBACK_UCI_ELO;
  return Math.round(Math.min(SF_MAX_UCI_ELO, Math.max(SF_MIN_UCI_ELO, cap)));
}

/** PROPOSED Nightmare strength cap: Elo → max search depth (1320→5 … 2800+→20). */
export function depthForElo(elo: number): number {
  return Math.max(4, Math.min(20, Math.round(5 + ((elo - SF_MIN_UCI_ELO) * 15) / 1480)));
}

export function nearestExplorerBand(rating: number): number {
  return EXPLORER_RATING_BANDS.reduce((a, b) => (Math.abs(b - rating) < Math.abs(a - rating) ? b : a));
}

function raceTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<null>((res) => { timer = setTimeout(() => res(null), ms); });
  return Promise.race([p.catch(() => null), t]).finally(() => clearTimeout(timer));
}

/** Non-blocking tablebase probe: resolves null on error or after timeoutMs, never later. */
export function raceTablebase(tb: TablebasePort, fen: string, timeoutMs = 1500): Promise<TablebaseResult | null> {
  return raceTimeout(tb.probe(fen, { interactive: true }), timeoutMs);
}

function sameMove(pos: Position, a: string, b: string): boolean {
  const ma = parseUci(a), mb = parseUci(b);
  if (!ma || !mb || !('from' in ma) || !('from' in mb)) return false;
  const na = normalizeMove(pos, ma), nb = normalizeMove(pos, mb);
  return 'from' in na && 'from' in nb && na.from === nb.from && na.to === nb.to && na.promotion === nb.promotion;
}

interface Picked { uci: string; analysis: EngineAnalysis }

export interface OrchestratorDeps {
  engine: OptionedEngine;
  lc0?: Lc0Port;
  explorer?: ExplorerPort;
  tablebase?: TablebasePort;
  budgets?: DeviceBudgets;
  config?: Partial<OrchestratorConfig>;
}

export class Orchestrator implements EngineMoveProvider {
  readonly config: OrchestratorConfig;
  constructor(private readonly deps: OrchestratorDeps) {
    this.config = { ...DEFAULT_ORCHESTRATOR_CONFIG, ...deps.config };
  }

  private get lc0Usable(): boolean { return !!this.deps.lc0 && this.deps.budgets?.lc0Enabled === true; }

  private modeBudget(mode: GameMode | 'NIGHTMARE'): SearchLimits {
    return this.deps.budgets?.perMode[mode] ?? (mode === 'NIGHTMARE' ? DEFAULT_NIGHTMARE_BUDGET : DEFAULT_MODE_BUDGET);
  }

  private clockCap(limits: SearchLimits, remainingMs?: number): SearchLimits {
    if (remainingMs === undefined) return limits;
    const cap = Math.max(100, Math.floor(remainingMs / this.config.clockFraction));
    return { ...limits, movetimeMs: Math.min(limits.movetimeMs ?? cap, cap) };
  }

  /** Per-profile search limits derived from DeviceBudgets.perMode (or defaults). */
  limitsFor(req: MoveRequest): SearchLimits {
    const b = this.modeBudget(req.mode);
    let l: SearchLimits;
    switch (req.profile) {
      case 'LADDER_HARD_APEX': l = { ...b }; break;
      case 'LADDER_MASTER':
        l = { depth: Math.min(b.depth ?? MASTER_CEILING.depth!, MASTER_CEILING.depth!),
          movetimeMs: Math.min(b.movetimeMs ?? MASTER_CEILING.movetimeMs!, MASTER_CEILING.movetimeMs!) };
        break;
      case 'LADDER_SPARRING_HUMANLIKE': case 'LADDER_CLUB_PLUS':
        l = { depth: b.depth, movetimeMs: Math.min(b.movetimeMs ?? LIMITED_CEILING_MS, LIMITED_CEILING_MS) };
        break;
      default: l = { ...b };
    }
    delete l.multiPv;
    return this.clockCap(l, req.remainingMs);
  }

  async chooseMove(req: MoveRequest): Promise<MoveDecision> {
    const pos = positionFromFen(req.fen);
    if (legalUcis(pos).length === 0) throw new Error('chooseMove: no legal moves (game over)');
    const cfg = this.config;
    switch (req.profile) {
      case 'LADDER_SPARRING_HUMANLIKE': {
        const elo = req.strengthCap ?? cfg.playerRating;
        const lc = await this.tryLc0(req, 'MAIA', elo);
        if (lc) return lc;
        const p = await this.sfPick(req.fen, { ...this.limitsFor(req), multiPv: 1 }, this.limited(elo));
        return { uci: p.uci, impl: 'STOCKFISH_LIMITED', analysis: p.analysis };
      }
      case 'LADDER_CLUB_PLUS': {
        const elo = req.strengthCap ?? cfg.playerRating + cfg.clubPlusMarginElo;
        const opts = this.limited(elo);
        const limits = { ...this.limitsFor(req), multiPv: 1 };
        const p = await this.avoidDraw(req, await this.sfPick(req.fen, limits, opts), limits, opts);
        return { uci: p.uci, impl: 'STOCKFISH_LIMITED', analysis: p.analysis };
      }
      case 'LADDER_MASTER': {
        const opts = { UCI_LimitStrength: false };
        const limits = { ...this.limitsFor(req), multiPv: 1 };
        const p = await this.avoidDraw(req, await this.sfPick(req.fen, limits, opts), limits, opts);
        return { uci: p.uci, impl: p.analysis.engine, analysis: p.analysis };
      }
      case 'LADDER_HARD_APEX': return this.hard(req, pos);
      case 'BOA': return this.boa(req, pos);
      case 'PRACTICAL_NIGHTMARE': return this.nightmare(req, pos);
      default: throw new Error(`profile ${req.profile} is not engine-driven`);
    }
  }

  // ------------------------------------------------------------------ building blocks

  private limited(elo: number): EngineOptions {
    return { UCI_LimitStrength: true, UCI_Elo: effectiveUciElo(elo) };
  }

  private async sfPick(fen: string, limits: SearchLimits, options: EngineOptions): Promise<Picked> {
    const analysis = await this.deps.engine.analyseWith(fen, limits, options);
    const uci = analysis.bestMove ?? analysis.lines[0]?.moves[0];
    if (!uci || !legalMove(positionFromFen(fen), uci)) throw new Error(`engine returned no legal move for ${fen} (${uci})`);
    return { uci, analysis };
  }

  private async tryLc0(req: MoveRequest, style: 'MAIA' | 'BOA', targetElo?: number): Promise<MoveDecision | null> {
    if (!this.lc0Usable) return null;
    try {
      const uci = await this.deps.lc0!.chooseMove(req.fen, { style, targetElo, limits: this.limitsFor(req) });
      if (legalMove(positionFromFen(req.fen), uci)) return { uci, impl: style === 'MAIA' ? 'LC0_MAIA' : 'LC0' };
    } catch { /* fall through to Stockfish */ }
    return null;
  }

  /** Counts of repetition keys in the game so far (current position included exactly once). */
  private historyKeys(req: MoveRequest): Map<string, number> {
    const counts = new Map<string, number>();
    const fens = [...req.history];
    const cur = keyOf(positionFromFen(req.fen));
    if (fens.length === 0 || keyOf(positionFromFen(fens[fens.length - 1]!)) !== cur) fens.push(req.fen);
    for (const f of fens) { const k = keyOf(positionFromFen(f)); counts.set(k, (counts.get(k) ?? 0) + 1); }
    return counts;
  }

  private static drawnAfter(counts: Map<string, number>, pos: Position): boolean {
    const ctx = pos.ctx();
    if (pos.isCheckmate(ctx)) return false;
    if (pos.isStalemate(ctx) || isDeadPosition(pos)) return true;
    if ((counts.get(keyOf(pos)) ?? 0) + 1 >= 3) return true; // threefold claimable (or fivefold)
    return pos.halfmoves >= 100;                             // fifty-move claimable (or 75 automatic)
  }

  /** §3.9: does playing `uci` complete a draw/claim, or allow the opponent to complete one next move? */
  wouldDraw(req: MoveRequest, uci: string, counts = this.historyKeys(req)): boolean {
    const pos = positionFromFen(req.fen);
    const m = legalMove(pos, uci);
    if (!m) return false;
    const after = pos.clone(); after.play(m);
    if (Orchestrator.drawnAfter(counts, after)) return true;
    const counts2 = new Map(counts);
    const k = keyOf(after); counts2.set(k, (counts2.get(k) ?? 0) + 1);
    for (const reply of legalUcis(after)) {
      const p2 = after.clone(); p2.play(legalMove(after, reply)!);
      if (Orchestrator.drawnAfter(counts2, p2)) return true;
    }
    return false;
  }

  private async avoidDraw(req: MoveRequest, chosen: Picked, limits: SearchLimits, options: EngineOptions): Promise<Picked> {
    if (!this.config.drawAvoidanceProfiles.includes(req.profile)) return chosen;
    const counts = this.historyKeys(req);
    if (!this.wouldDraw(req, chosen.uci, counts)) return chosen;
    let analysis = chosen.analysis;
    if (analysis.lines.length < 2) analysis = await this.deps.engine.analyseWith(req.fen, { ...limits, multiPv: 4 }, options);
    const best = analysis.lines[0];
    if (!best) return chosen;
    const evalCp = lineCp(best);
    const { minEvalCp, maxSacrificeCp } = this.config.drawAvoidance;
    if (evalCp < minEvalCp) return chosen;
    const pos = positionFromFen(req.fen);
    for (const line of analysis.lines) {
      const mv = line.moves[0];
      if (!mv || sameMove(pos, mv, chosen.uci) || !legalMove(pos, mv)) continue;
      if (lineCp(line) >= evalCp - maxSacrificeCp && !this.wouldDraw(req, mv, counts)) return { uci: mv, analysis };
    }
    return chosen;
  }

  // ------------------------------------------------------------------ profiles

  private async hard(req: MoveRequest, pos: Position): Promise<MoveDecision> {
    const tb = this.deps.tablebase;
    const tbP = tb && pos.board.occupied.size() <= this.config.tablebaseMaxPieces
      ? raceTablebase(tb, req.fen, this.config.tablebaseTimeoutMs) : Promise.resolve(null);
    const opts = { UCI_LimitStrength: false };
    const limits = { ...this.limitsFor(req), multiPv: 1 };
    const [tbRes, picked] = await Promise.all([tbP, this.sfPick(req.fen, limits, opts)]);
    const tbMove = tbRes?.bestMoves[0];
    if (tbMove && legalMove(pos, tbMove)) return { uci: tbMove, impl: picked.analysis.engine, analysis: picked.analysis };
    const p = await this.avoidDraw(req, picked, limits, opts);
    return { uci: p.uci, impl: p.analysis.engine, analysis: p.analysis };
  }

  private async boa(req: MoveRequest, pos: Position): Promise<MoveDecision> {
    const lc = await this.tryLc0(req, 'BOA', req.strengthCap);
    if (lc) return lc;
    if (req.strengthCap !== undefined) {
      const p = await this.sfPick(req.fen, { ...this.limitsFor(req), multiPv: 1 }, this.limited(req.strengthCap));
      return { uci: p.uci, impl: 'STOCKFISH_LIMITED', analysis: p.analysis };
    }
    const p = await this.sfPick(req.fen, { ...this.limitsFor(req), multiPv: 3 }, { UCI_LimitStrength: false });
    const lines = p.analysis.lines;
    const c1 = lines[0] ? lineCp(lines[0]) : 0;
    const quiet = (uci: string) => {
      const m = legalMove(pos, uci);
      if (!m) return false;
      const isCastle = pos.board.king.has(m.from) && pos.board[pos.turn].has(m.to);
      const capture = !isCastle && (pos.board.occupied.has(m.to) || (pos.board.pawn.has(m.from) && m.to === pos.epSquare));
      const after = pos.clone(); after.play(m);
      return !capture && !after.isCheck();
    };
    for (const l of lines) {
      const mv = l.moves[0];
      if (mv && c1 - lineCp(l) <= this.config.boaMarginCp && quiet(mv)) return { uci: mv, impl: p.analysis.engine, analysis: p.analysis };
    }
    return { uci: p.uci, impl: p.analysis.engine, analysis: p.analysis };
  }

  /** §3.3 Practical Nightmare. Depths scale by (budget depth / 20) on slower phones / strength caps. */
  private async nightmare(req: MoveRequest, pos: Position): Promise<MoveDecision> {
    const n = this.config.nightmare;
    const eng = this.deps.engine;
    const opts: EngineOptions = { UCI_LimitStrength: false };
    const budget = this.clockCap(this.modeBudget('NIGHTMARE'), req.remainingMs);
    let depthCap = budget.depth ?? n.pciDeep;
    if (req.strengthCap !== undefined) depthCap = Math.min(depthCap, depthForElo(req.strengthCap)); // step 6
    const scale = Math.min(1, depthCap / n.pciDeep);
    const d = (x: number) => Math.max(1, Math.round(x * scale));
    const totalMs = budget.movetimeMs;
    const rootMs = totalMs ? Math.max(50, Math.floor(totalMs * 0.25)) : undefined;

    // Step 1: MultiPV k=5 at depth ≥ 20 (or budget).
    const root = await eng.analyseWith(req.fen, { depth: depthCap, multiPv: n.k, ...(rootMs ? { movetimeMs: rootMs } : {}) }, opts);
    const lines = root.lines.filter((l) => l.moves[0] && legalMove(pos, l.moves[0]));
    if (lines.length === 0) { const p = await this.sfPick(req.fen, { depth: depthCap, multiPv: 1 }, opts); return { uci: p.uci, impl: p.analysis.engine, analysis: p.analysis }; }
    const c1 = lineCp(lines[0]!);
    const m1 = lines[0]!.moves[0]!;
    // Soundness first: a forced mate is never traded for complications.
    if (lines[0]!.mate !== null && lines[0]!.mate > 0) return { uci: m1, impl: root.engine, analysis: root };
    // Step 2: objectively sound candidates.
    const sound = lines.filter((l) => c1 - lineCp(l) <= n.soundCp && winProb(c1) - winProb(lineCp(l)) <= n.soundWinPct);
    if (sound.length <= 1) return { uci: m1, impl: root.engine, analysis: root };

    const perSearchMs = totalMs ? Math.max(30, Math.floor((totalMs - (rootMs ?? 0)) / (4 * sound.length))) : undefined;
    const lim = (depth: number, multiPv: number): SearchLimits => ({ depth, multiPv, ...(perSearchMs ? { movetimeMs: perSearchMs } : {}) });
    const band = nearestExplorerBand(req.strengthCap ?? this.config.playerRating);

    let bestUci = m1; let bestScore = -Infinity;
    for (const cand of sound) {
      const mi = cand.moves[0]!;
      const ci = lineCp(cand);
      const pi = pos.clone(); pi.play(legalMove(pos, mi)!);
      const fenI = fenOf(pi);
      const terminal = legalUcis(pi).length === 0;
      let pci = 0, trap = 0, human = 0;
      if (!terminal) {
        // Step 3a: PCI(P_i).
        const shallow = await eng.analyseWith(fenI, lim(d(n.pciShallow), 1), opts);
        const deep = await eng.analyseWith(fenI, lim(d(n.pciDeep), n.k), opts);
        pci = computePci(fenI, { shallow, deep }).pci;
        // Step 3b: trap gap (shallow d=6 vs deep d=18 reply of the human).
        const tShallow = d(n.trapShallow) === d(n.pciShallow) ? shallow : await eng.analyseWith(fenI, lim(d(n.trapShallow), 1), opts);
        const tDeep = d(n.trapDeep) === d(n.pciDeep) ? deep : await eng.analyseWith(fenI, lim(d(n.trapDeep), n.k), opts);
        const rS = tShallow.lines[0]?.moves[0];
        const rD = tDeep.lines[0]?.moves[0];
        if (rS && rD && !sameMove(pi, rS, rD) && legalMove(pi, rS)) {
          const cDeepRD = lineCp(tDeep.lines[0]!);
          const inDeep = tDeep.lines.find((l) => l.moves[0] && sameMove(pi, l.moves[0], rS));
          let cDeepRS: number;
          if (inDeep) cDeepRS = lineCp(inDeep);
          else {
            const after = pi.clone(); after.play(legalMove(pi, rS)!);
            const ctx = after.ctx();
            if (after.isCheckmate(ctx)) cDeepRS = 1000;
            else if (after.isStalemate(ctx)) cDeepRS = 0;
            else {
              const a = await eng.analyseWith(fenOf(after), lim(Math.max(1, d(n.trapDeep) - 1), 1), opts);
              cDeepRS = a.lines[0] ? -lineCp(a.lines[0]) : 0;
            }
          }
          trap = Math.max(0, winProb(cDeepRD) - winProb(cDeepRS));
        }
        // Step 3c: human blunder rate from the (cached, authenticated) Explorer; 0 if absent.
        if (this.deps.explorer && rD) human = await this.humanBlunderRate(fenI, pi, rD, band);
      }
      // Step 4.
      const score = n.weights.pci * pci + n.weights.trap * trap + n.weights.human * human - n.weights.cpLoss * (c1 - ci);
      if (score > bestScore) { bestScore = score; bestUci = mi; }
    }
    return { uci: bestUci, impl: root.engine, analysis: root };
  }

  private async humanBlunderRate(fen: string, pos: Position, bestReply: string, band: number): Promise<number> {
    const res: ExplorerResult | null = await raceTimeout(
      this.deps.explorer!.lookup('lichess', fen, { ratings: [band], speeds: ['rapid', 'classical'] }),
      this.config.explorerTimeoutMs,
    );
    if (!res) return 0;
    const total = res.white + res.draws + res.black;
    if (total < this.config.explorerMinSamples) return 0;
    const mv = res.moves.find((m) => sameMove(pos, m.uci, bestReply));
    const played = mv ? mv.white + mv.draws + mv.black : 0;
    return Math.max(0, Math.min(100, 100 * (1 - played / total)));
  }
}

