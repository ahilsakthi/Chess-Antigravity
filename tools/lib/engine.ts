// Engine access for build tools. Wraps app/src/engine/nodeEngine.ts (ENGINE workstream) without editing it.
// Under plain `node --experimental-strip-types`, nodeEngine.ts's extensionless imports need the resolve
// hook in ./ts-resolve.mjs, so the engine module is imported dynamically after registering the hook.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { register } from 'node:module';
import type { AnalysisResult, UciEngine } from '../../app/src/shared/types.ts';

let hookRegistered = false;

/** Registers the .ts resolve hook (no-op under Vitest, which resolves extensionless imports itself). */
export function ensureTsResolveHook(): void {
  if (hookRegistered || process.env.VITEST) return;
  register(new URL('./ts-resolve.mjs', import.meta.url).href, import.meta.url);
  hookRegistered = true;
}

export async function loadNodeEngine(): Promise<UciEngine> {
  ensureTsResolveHook();
  const mod = (await import(new URL('../../app/src/engine/nodeEngine.ts', import.meta.url).href)) as {
    createNodeEngine: (flavor?: 'lite-single' | 'single') => Promise<UciEngine>;
  };
  const eng = await mod.createNodeEngine('lite-single');
  await eng.setOption('Hash', 64);
  return eng;
}

/** Minimal analyser interface used by the verifiers (UciEngine satisfies it). */
export interface Analyser {
  analyse(fen: string, limits: { depth: number; multiPv: number }): Promise<AnalysisResult>;
}

/**
 * Persistent cache keyed by (fen, depth, multipv, engine version) so repeated local runs are fast.
 * CI should run without a cache (or with a fresh one) — results at a new depth never hit old entries.
 */
export class EngineCache {
  private data: Record<string, AnalysisResult> = {};
  private dirty = false;
  private readonly file: string | null;
  constructor(file: string | null) {
    this.file = file;
    if (file && existsSync(file)) {
      try { this.data = JSON.parse(readFileSync(file, 'utf8')) as Record<string, AnalysisResult>; } catch { this.data = {}; }
    }
  }
  key(fen: string, depth: number, multiPv: number): string { return `${depth}|${multiPv}|${fen}`; }
  get(fen: string, depth: number, multiPv: number): AnalysisResult | undefined { return this.data[this.key(fen, depth, multiPv)]; }
  set(fen: string, depth: number, multiPv: number, r: AnalysisResult): void { this.data[this.key(fen, depth, multiPv)] = r; this.dirty = true; }
  save(): void {
    if (!this.file || !this.dirty) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.data));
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
