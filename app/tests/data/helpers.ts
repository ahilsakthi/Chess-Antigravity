// Test fakes for DATA tests. These stand in for ENGINE (drawRules, orchestrator) and COACH ports.
import { Chess, makeUci } from 'chessops';
import { parseFen } from 'chessops/fen';
import type { IdSource, SecretStore, TimeSource } from '../../src/shared/platform';
import type {
  AutopsyInput, AutopsyOutput, ClaimableDraw, CoachPort, DrawState, EngineMoveProvider, EvaluateDrawState, MoveDecision, MoveRequest,
} from '../../src/shared/ports';
import type { AnalysisResult, MistakeTier } from '../../src/shared/types';

export class FakeTime implements TimeSource {
  constructor(public t = Date.UTC(2026, 10, 21, 10, 0, 0)) {}
  nowMs() { return this.t; }
  nowIso() { return new Date(this.t).toISOString(); }
  advance(ms: number) { this.t += ms; }
}

export function seqIds(prefix = 'id'): IdSource {
  let n = 0;
  return { newId: () => `${prefix}-${String(++n).padStart(5, '0')}` };
}

const pos = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

/** Minimal rules evaluator (real one is ENGINE's drawRules.ts). `force` overrides claimables. */
export function fakeDrawRules(force?: { claimable?: ClaimableDraw[] }): EvaluateDrawState & { calls: string[][] } {
  const calls: string[][] = [];
  const fn = ((fens: string[]): DrawState => {
    calls.push(fens);
    const last = fens[fens.length - 1]!;
    const p = pos(last);
    const reps = fens.filter((f) => key(f) === key(last)).length;
    let automatic: DrawState['automatic'] = null;
    if (p.isCheckmate()) automatic = 'CHECKMATE';
    else if (p.isStalemate()) automatic = 'STALEMATE';
    else if (p.isInsufficientMaterial()) automatic = 'INSUFFICIENT_MATERIAL';
    else if (p.halfmoves >= 150) automatic = 'SEVENTY_FIVE_MOVE';
    else if (reps >= 5) automatic = 'FIVEFOLD';
    const claimable: ClaimableDraw[] = force?.claimable ? [...force.claimable] : [];
    if (!force?.claimable) {
      if (p.halfmoves >= 100) claimable.push('FIFTY_MOVE');
      if (reps >= 3) claimable.push('THREEFOLD');
    }
    return { automatic, claimable };
  }) as EvaluateDrawState & { calls: string[][] };
  fn.calls = calls;
  return fn;
}

/** Scripted engine: plays queued UCI moves, then the first legal move. Can burn fake time and fail. */
export class FakeEngine implements EngineMoveProvider {
  requests: MoveRequest[] = [];
  script: string[] = [];
  failNext = 0;
  thinkMs = 0;
  withAnalysis = false;
  constructor(private readonly time?: FakeTime) {}
  async chooseMove(req: MoveRequest): Promise<MoveDecision> {
    this.requests.push(req);
    if (this.time && this.thinkMs) this.time.advance(this.thinkMs);
    if (this.failNext > 0) { this.failNext--; throw new Error('engine crashed'); }
    const uci = this.script.shift() ?? firstLegal(req.fen);
    const analysis: AnalysisResult = {
      fen: req.fen, depth: 12, engine: 'STOCKFISH_WASM', engineVersion: 'sf-test',
      lines: [{ moves: [uci], cp: 35, mate: null, depth: 12, multipv: 1 }],
    };
    return { uci, impl: 'STOCKFISH_WASM', ...(this.withAnalysis ? { analysis } : {}) };
  }
}

export function firstLegal(fen: string): string {
  const p = pos(fen);
  for (const [from, dests] of p.allDests()) for (const to of dests) return makeUci({ from, to });
  throw new Error('no legal move');
}

/** Coach fake: returns a fixed ΔW / tier; records inputs. */
export class FakeCoach implements CoachPort {
  inputs: AutopsyInput[] = [];
  constructor(public winProbDrop = 15, public tier: MistakeTier = 'MISTAKE', public nearEqual = false) {}
  async autopsy(input: AutopsyInput): Promise<AutopsyOutput> {
    this.inputs.push(input);
    return {
      factSheet: {
        error_tier: this.tier, win_prob_drop: this.winProbDrop, played_move_san: 'x', best_move_san: 'Nf3', is_near_equal: this.nearEqual,
        alternative_moves_san: [], tactical_motifs_allowed: ['fork'], positional_laws_broken: [], opponent_threat_before_move: null,
        refutation_line_san: [], best_line_san: ['Nf3'], board_arrows: [{ orig: 'g1', dest: 'f3', brush: 'green' }],
        highlighted_squares: ['f3'], phase: 'OPENING',
      },
      rendered: {
        layer1_tactical_refutation: 'L1', layer2_positional_cause: 'L2', layer3_missed_prophylaxis: 'L3', layer4_superior_plan: 'L4',
        template_ids: ['T1'], generation_source: 'DETERMINISTIC_TEMPLATE',
      },
    };
  }
}

export class MemorySecretStore implements SecretStore {
  m = new Map<string, string>();
  async get(k: string) { return this.m.get(k) ?? null; }
  async set(k: string, v: string) { this.m.set(k, v); }
  async remove(k: string) { this.m.delete(k); }
}

/** Collects every key of a (nested) object. */
export function deepKeys(o: unknown, out: string[] = []): string[] {
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { out.push(k); deepKeys(v, out); }
  return out;
}
