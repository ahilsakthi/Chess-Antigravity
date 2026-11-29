// Engine access for build tools. Wraps app/src/engine/nodeEngine.ts (ENGINE workstream) without editing it.
// Under plain `node --experimental-strip-types`, nodeEngine.ts's extensionless imports need the resolve
// hook in ./ts-resolve.mjs, so the engine module is imported dynamically after registering the hook.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRequire, register } from 'node:module';
import type { AnalysisResult, UciEngine } from '../../app/src/shared/types.ts';

let hookRegistered = false;

/** Registers the .ts resolve hook (no-op under Vitest, which resolves extensionless imports itself). */
export function ensureTsResolveHook(): void {
  if (hookRegistered || process.env.VITEST) return;
  register(new URL('./ts-resolve.mjs', import.meta.url).href, import.meta.url);
  hookRegistered = true;
}

/** Fixed engine settings for deterministic content verification (C-2). */
export const ENGINE_THREADS = 1;
export const ENGINE_HASH_MB = 64;

/**
 * Wraps an engine so every analyse() starts from a cleared hash table (`ucinewgame`). With Threads=1 and a fixed
 * depth, Stockfish is then a pure function of (fen, depth, MultiPV): results no longer depend on which items were
 * analysed earlier in the run or on which parallel worker picked an item up (the source of the CI flip-flops).
 */
export function deterministicEngine<T extends UciEngine>(eng: T): T {
  const analyse = eng.analyse.bind(eng);
  return { ...eng, analyse: async (fen: string, limits: Parameters<T['analyse']>[1]) => { await eng.newGame(); return analyse(fen, limits); } } as T;
}

export async function loadNodeEngine(): Promise<UciEngine> {
  ensureTsResolveHook();
  const mod = (await import(new URL('../../app/src/engine/nodeEngine.ts', import.meta.url).href)) as {
    createNodeEngine: (flavor?: 'lite-single' | 'single') => Promise<UciEngine>;
  };
  const eng = await mod.createNodeEngine('lite-single');
  await eng.setOption('Threads', ENGINE_THREADS);
  await eng.setOption('Hash', ENGINE_HASH_MB);
  return deterministicEngine(eng);
}

/**
 * Identity of the engine build used for verification, for cache keys: npm package version plus a SHA-256 over the
 * engine's JS + WASM files (the exact Stockfish build; the npm package does not expose the upstream commit).
 */
export function engineFingerprint(flavor: 'lite-single' | 'single' = 'lite-single'): string {
  const require = createRequire(import.meta.url);
  const pkg = JSON.parse(readFileSync(require.resolve('stockfish/package.json'), 'utf8')) as { version: string };
  const js = (require('stockfish') as { findEngine: (f: string) => string }).findEngine(flavor);
  const h = createHash('sha256');
  h.update(readFileSync(js));
  const wasm = js.replace(/\.js$/, '.wasm');
  if (existsSync(wasm)) h.update(readFileSync(wasm));
  return `stockfish.js@${pkg.version}/${flavor}/sha256:${h.digest('hex').slice(0, 16)}/threads=${ENGINE_THREADS}/hash=${ENGINE_HASH_MB}`;
}

/** Minimal analyser interface used by the verifiers (UciEngine satisfies it). */
export interface Analyser {
  /** Optional: clears engine state (ucinewgame). verify_content calls it before every search when present. */
  newGame?(): Promise<void>;
  analyse(fen: string, limits: { depth: number; multiPv: number }): Promise<AnalysisResult>;
}

/**
 * Persistent per-search cache keyed by (fen, depth, multipv) and scoped to one engine build (`engineId`, see
 * engineFingerprint): a different Stockfish build discards the whole file, so stale results can never leak.
 */
export class EngineCache {
  private data: Record<string, AnalysisResult> = {};
  private dirty = false;
  private readonly file: string | null;
  private readonly engineId: string;
  constructor(file: string | null, engineId = 'unknown-engine') {
    this.file = file;
    this.engineId = engineId;
    if (file && existsSync(file)) {
      try {
        const j = JSON.parse(readFileSync(file, 'utf8')) as { engine?: string; entries?: Record<string, AnalysisResult> };
        if (j.engine === engineId && j.entries) this.data = j.entries;
      } catch { this.data = {}; }
    }
  }
  key(fen: string, depth: number, multiPv: number): string { return `${depth}|${multiPv}|${fen}`; }
  get(fen: string, depth: number, multiPv: number): AnalysisResult | undefined { return this.data[this.key(fen, depth, multiPv)]; }
  set(fen: string, depth: number, multiPv: number, r: AnalysisResult): void { this.data[this.key(fen, depth, multiPv)] = r; this.dirty = true; }
  save(): void {
    if (!this.file || !this.dirty) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify({ engine: this.engineId, entries: this.data }));
    this.dirty = false;
  }
}

export function cachedAnalyser(engine: Analyser, cache: EngineCache | null): Analyser {
  return {
    async analyse(fen, limits) {
      const hit = cache?.get(fen, limits.depth, limits.multiPv);
      if (hit) return hit;
      const r = await engine.analyse(fen, limits);
      // A position with fewer legal moves than multiPv simply returns fewer lines; that is fine to cache.
      cache?.set(fen, limits.depth, limits.multiPv, r);
      return r;
    },
  };
}
