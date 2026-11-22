// Node test engine: Stockfish 19 "lite-single" WASM via the npm `stockfish` package.
// Used by unit tests and build tools only. Never bundled into the app.
// Built on the shared UCI driver (uciEngine.ts): rejects pending calls if the process dies,
// and returns EngineAnalysis (adds bestMove / nodes).
import { createRequire } from 'node:module';
import type { UciEngine } from '../shared/types';
import { createUciEngine } from './uciEngine';

export async function createNodeEngine(flavor: 'lite-single' | 'single' = 'lite-single'): Promise<UciEngine> {
  const require = createRequire(import.meta.url);
  const { spawn } = await import('node:child_process');
  const findEngine = (require('stockfish') as { findEngine: (f: string) => string }).findEngine;
  const child = spawn(process.execPath, [findEngine(flavor)], { stdio: ['pipe', 'pipe', 'pipe'] });
  let lineCb: (l: string) => void = () => {};
  let fatalCb: (e: Error) => void = () => {};
  let closing = false;
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (l) lineCb(l);
    }
  });
  child.stdin.on('error', () => { /* EPIPE after exit is reported via 'exit' */ });
  child.on('exit', (code, signal) => { fatalCb(new Error(`engine process exited (code ${code}, signal ${signal})${closing ? ' after quit' : ''}`)); });
  const eng = createUciEngine({
    send: (cmd) => { if (!child.stdin.destroyed) child.stdin.write(cmd + '\n'); },
    onLine: (cb) => { lineCb = cb; },
    onFatal: (cb) => { fatalCb = cb; },
    close: () => { closing = true; child.stdin.end(); setTimeout(() => child.kill(), 200).unref?.(); },
  }, 'STOCKFISH_WASM', { engineVersion: `stockfish.js 19 ${flavor}`, timeoutMs: Number(process.env.GF_ENGINE_TIMEOUT_MS) || 120_000 });  // CI content verification at depth 24 sets a longer limit
  await eng.init();
  return eng;
}
