// Node test engine: Stockfish 19 "lite-single" WASM via the npm `stockfish` package.
// Used by unit tests and build tools only. Never bundled into the app.
import { createRequire } from 'node:module';
import type { AnalysisResult, PvLine, SearchLimits, UciEngine } from '../shared/types';
import { parseInfoLine } from './uciParse';

export async function createNodeEngine(flavor: 'lite-single' | 'single' = 'lite-single'): Promise<UciEngine> {
  const require = createRequire(import.meta.url);
  const { spawn } = await import('node:child_process');
  const findEngine = (require('stockfish') as { findEngine: (f: string) => string }).findEngine;
  const child = spawn(process.execPath, [findEngine(flavor)], { stdio: ['pipe', 'pipe', 'pipe'] });
  let listener: ((l: string) => void) | null = null;
  const lines: string[] = [];
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!l) continue;
      if (listener) listener(l); else lines.push(l);
    }
  });
  const send = (cmd: string) => { child.stdin.write(cmd + '\n'); };
  const waitFor = (pred: (l: string) => boolean, onLine?: (l: string) => void, timeoutMs = 120000) =>
    new Promise<string>((resolve, reject) => {
      const to = setTimeout(() => { listener = null; reject(new Error('engine timeout')); }, timeoutMs);
      listener = (l) => { onLine?.(l); if (pred(l)) { clearTimeout(to); listener = null; resolve(l); } };
      while (lines.length) { const l = lines.shift()!; onLine?.(l); if (pred(l)) { clearTimeout(to); listener = null; resolve(l); return; } }
    });
  let multiPv = 1;
  const eng: UciEngine = {
    impl: 'STOCKFISH_WASM',
    async init() { send('uci'); await waitFor((l) => l === 'uciok'); send('isready'); await waitFor((l) => l === 'readyok'); },
    async setOption(name, value) {
      if (name === 'MultiPV') multiPv = Number(value);
      send(`setoption name ${name} value ${value}`); send('isready'); await waitFor((l) => l === 'readyok');
    },
    async newGame() { send('ucinewgame'); send('isready'); await waitFor((l) => l === 'readyok'); },
    async analyse(fen: string, limits: SearchLimits): Promise<AnalysisResult> {
      const mpv = limits.multiPv ?? multiPv;
      if (mpv !== multiPv) await eng.setOption('MultiPV', mpv);
      const best = new Map<number, PvLine>();
      let depth = 0;
      send(`position fen ${fen}`);
      const parts = ['go'];
      if (limits.depth) parts.push('depth', String(limits.depth));
      if (limits.movetimeMs) parts.push('movetime', String(limits.movetimeMs));
      if (limits.nodes) parts.push('nodes', String(limits.nodes));
      if (parts.length === 1) parts.push('depth', '12');
      send(parts.join(' '));
      await waitFor((l) => l.startsWith('bestmove'), (l) => {
        const pv = parseInfoLine(l);
        if (pv) { best.set(pv.multipv, pv); depth = Math.max(depth, pv.depth); }
      });
      const linesOut = [...best.values()].sort((a, b) => a.multipv - b.multipv);
      return { fen, lines: linesOut, depth, engine: 'STOCKFISH_WASM', engineVersion: `stockfish.js 19 ${flavor}` };
    },
    async stop() { send('stop'); },
    async quit() { send('quit'); child.stdin.end(); setTimeout(() => child.kill(), 200); },
  };
  await eng.init();
  return eng;
}
