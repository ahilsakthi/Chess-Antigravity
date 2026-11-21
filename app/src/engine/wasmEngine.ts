// Stockfish WASM in a browser Web Worker (BRD §2.2 fallback engine). The worker factory is
// injected so the app can do `createWasmEngine(() => new Worker(stockfishUrl))` and tests can
// pass a fake worker. UCI lines travel via postMessage (stockfish.js posts one string per line).
import type { UciEngine } from '../shared/types';
import { createUciEngine, type UciEngineOptions } from './uciEngine';

/** Minimal structural subset of the DOM Worker used here. */
export interface WorkerLike {
  postMessage(message: string): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  terminate(): void;
}

export function createWasmEngine(workerFactory: () => WorkerLike, opts: UciEngineOptions = {}): UciEngine {
  const worker = workerFactory();
  let lineCb: (l: string) => void = () => {};
  let fatalCb: (e: Error) => void = () => {};
  worker.onmessage = (ev) => {
    const d = ev.data;
    if (typeof d === 'string') lineCb(d);
  };
  worker.onerror = (ev) => {
    const msg = (ev as { message?: string } | null)?.message ?? 'worker error';
    fatalCb(new Error(`stockfish worker crashed: ${msg}`));
  };
  return createUciEngine({
    send: (cmd) => worker.postMessage(cmd),
    onLine: (cb) => { lineCb = cb; },
    onFatal: (cb) => { fatalCb = cb; },
    close: () => worker.terminate(),
  }, 'STOCKFISH_WASM', { engineVersion: opts.engineVersion, timeoutMs: opts.timeoutMs });
}

/** Convenience factory for EngineBridge: creates and initialises the WASM engine. */
export function wasmEngineFactory(workerFactory: () => WorkerLike, opts: UciEngineOptions = {}): () => Promise<UciEngine> {
  return async () => {
    const e = createWasmEngine(workerFactory, opts);
    await e.init();
    return e;
  };
}
