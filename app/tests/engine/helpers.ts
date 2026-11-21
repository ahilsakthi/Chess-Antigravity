// Test doubles for the ENGINE suite.
import type { AnalysisResult, EngineImpl, PvLine, SearchLimits, UciEngine } from '../../src/shared/types';
import type { EngineOptions, OptionedEngine } from '../../src/engine/engineBridge';
import type { EngineAnalysis } from '../../src/engine/uciEngine';
import { positionKey } from '../../src/domain/drawRules';

export function line(moves: string, cp: number | null, multipv: number, mate: number | null = null, depth = 20): PvLine {
  return { moves: moves.split(' '), cp, mate, depth, multipv };
}

export type Table = (key: string, limits: SearchLimits) => { lines: PvLine[]; bestMove?: string } | PvLine[];

/** OptionedEngine whose answers come from a table keyed by positionKey(fen). */
export class StubEngine implements OptionedEngine {
  readonly impl: EngineImpl = 'STOCKFISH_WASM';
  calls: { fen: string; limits: SearchLimits; options: EngineOptions }[] = [];
  constructor(private readonly table: Table, private readonly delayMs = 0) {}
  async analyseWith(fen: string, limits: SearchLimits, options: EngineOptions): Promise<EngineAnalysis> {
    this.calls.push({ fen, limits, options });
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    const r = this.table(positionKey(fen), limits);
    const all = Array.isArray(r) ? r : r.lines;
    const lines = all.slice(0, limits.multiPv ?? 1).map((l, i) => ({ ...l, multipv: i + 1 }));
    const bestMove = (Array.isArray(r) ? undefined : r.bestMove) ?? lines[0]?.moves[0] ?? null;
    return { fen, lines, depth: limits.depth ?? 1, engine: this.impl, bestMove };
  }
  analyse(fen: string, limits: SearchLimits): Promise<AnalysisResult> { return this.analyseWith(fen, limits, {}); }
}

/** Scriptable low-level UciEngine for bridge tests. */
export class StubUci implements UciEngine {
  options: [string, string | number | boolean][] = [];
  analyses: { fen: string; limits: SearchLimits }[] = [];
  newGames = 0; quits = 0; active = 0; maxActive = 0;
  failOnAnalyse: number[] = []; // 1-based call numbers that throw
  delayMs = 0;
  constructor(readonly impl: EngineImpl) {}
  async init() {}
  async setOption(name: string, value: string | number | boolean) { this.options.push([name, value]); }
  async newGame() { this.newGames++; }
  async analyse(fen: string, limits: SearchLimits): Promise<AnalysisResult> {
    this.analyses.push({ fen, limits });
    this.active++; this.maxActive = Math.max(this.maxActive, this.active);
    try {
      if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
      if (this.failOnAnalyse.includes(this.analyses.length)) throw new Error(`${this.impl} crashed`);
      return { fen, lines: [line('e2e4', 20, 1)], depth: limits.depth ?? 1, engine: this.impl };
    } finally { this.active--; }
  }
  async stop() {}
  async quit() { this.quits++; }
}
