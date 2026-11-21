// Generic UCI driver over any line transport (Web Worker, native Capacitor plugin, child process).
// ANDROID can wrap the native Stockfish plugin as a UciTransport and pass
// `() => Promise.resolve(createUciEngine(transport, 'STOCKFISH_NATIVE'))` to EngineBridge.
import type { AnalysisResult, EngineImpl, PvLine, SearchLimits, UciEngine } from '../shared/types';
import { parseBestMove, parseInfoLine, parseNodes } from './uciParse';

/**
 * AnalysisResult plus fields the shared type does not (yet) carry. `bestMove` is the engine's
 * actual `bestmove` (differs from PV1 under UCI_LimitStrength / Skill Level). Requested as an
 * optional addition to `AnalysisResult` in shared/types.ts (see hand-off report).
 */
export interface EngineAnalysis extends AnalysisResult { bestMove?: string | null; nodes?: number }

export interface UciTransport {
  send(cmd: string): void;
  /** Registers the single line consumer (one UCI line per call; transport splits on newlines). */
  onLine(cb: (line: string) => void): void;
  /** Registers a fatal-error consumer (worker error, process exit, plugin crash). */
  onFatal(cb: (err: Error) => void): void;
  close(): void;
}

export interface UciEngineOptions { engineVersion?: string; timeoutMs?: number }

/** Builds a UciEngine on top of a transport. The returned engine is NOT initialised (call init()). */
export function createUciEngine(transport: UciTransport, impl: EngineImpl, opts: UciEngineOptions = {}): UciEngine {
  const timeoutMs = opts.timeoutMs ?? 300_000;
  const backlog: string[] = [];
  let waiter: { pred: (l: string) => boolean; onLine?: (l: string) => void; resolve: (l: string) => void; reject: (e: Error) => void } | null = null;
  let dead: Error | null = null;
  let version = opts.engineVersion;
  let multiPv = 1;

  const deliver = (l: string) => {
    if (l.startsWith('id name ')) version ??= l.slice(8);
    if (!waiter) { backlog.push(l); return; }
    const w = waiter;
    w.onLine?.(l);
    if (w.pred(l)) { waiter = null; w.resolve(l); }
  };
  transport.onLine((raw) => { for (const part of raw.split('\n')) { const l = part.trim(); if (l) deliver(l); } });
  transport.onFatal((err) => {
    dead = err;
    const w = waiter; waiter = null;
    w?.reject(err);
  });

  const send = (cmd: string) => { if (dead) throw dead; transport.send(cmd); };
  const waitFor = (pred: (l: string) => boolean, onLine?: (l: string) => void) =>
    new Promise<string>((resolve, reject) => {
      if (dead) { reject(dead); return; }
      while (backlog.length) {
        const l = backlog.shift()!; onLine?.(l);
        if (pred(l)) { resolve(l); return; }
      }
      const to = setTimeout(() => { waiter = null; reject(new Error('engine timeout')); }, timeoutMs);
      waiter = {
        pred, onLine,
        resolve: (l) => { clearTimeout(to); resolve(l); },
        reject: (e) => { clearTimeout(to); reject(e); },
      };
    });
  const ready = async () => { send('isready'); await waitFor((l) => l === 'readyok'); };

  const eng: UciEngine = {
    impl,
    async init() { send('uci'); await waitFor((l) => l === 'uciok'); await ready(); },
    async setOption(name, value) {
      if (name === 'MultiPV') multiPv = Number(value);
      send(`setoption name ${name} value ${value}`);
      await ready();
    },
    async newGame() { send('ucinewgame'); await ready(); },
    async analyse(fen: string, limits: SearchLimits): Promise<EngineAnalysis> {
      const mpv = limits.multiPv ?? multiPv;
      if (mpv !== multiPv) await eng.setOption('MultiPV', mpv);
      const best = new Map<number, PvLine>();
      let depth = 0; let nodes: number | undefined;
      send(`position fen ${fen}`);
      const parts = ['go'];
      if (limits.depth) parts.push('depth', String(limits.depth));
      if (limits.movetimeMs) parts.push('movetime', String(limits.movetimeMs));
      if (limits.nodes) parts.push('nodes', String(limits.nodes));
      if (parts.length === 1) parts.push('depth', '12');
      send(parts.join(' '));
      const last = await waitFor((l) => l.startsWith('bestmove'), (l) => {
        const n = parseNodes(l); if (n !== null) nodes = n;
        const pv = parseInfoLine(l);
        if (pv) {
          // A new iteration restarts multipv numbering; keep the latest line per multipv slot.
          best.set(pv.multipv, pv); depth = Math.max(depth, pv.depth);
        }
      });
      const lines = [...best.values()].sort((a, b) => a.multipv - b.multipv);
      return { fen, lines, depth, engine: impl, engineVersion: version, bestMove: parseBestMove(last) ?? null, nodes };
    },
    async stop() { if (!dead) transport.send('stop'); },
    async quit() { try { if (!dead) transport.send('quit'); } finally { transport.close(); } },
  };
  return eng;
}
