// Item-level verification cache (C-2). A verified item's report is reused when NOTHING that could change the
// verdict has changed: the item's content hash, the Stockfish build (engineFingerprint), the requested/escalation
// depths, the tolerance band, the evaluation-wording table, the verifier version and the strictness flags.
// Only PASS reports are cached (a PASS_PENDING_TABLEBASE or FAIL report is always recomputed), so the cache can
// make verification faster but can never turn a failure into a pass.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { canonicalJson } from './content.ts';

/** Bump when verify_content's checking logic changes in a way that can alter verdicts. */
export const VERIFIER_VERSION = 2;

export interface VerifyCacheKeyParts {
  itemHash: string;
  engineId: string;
  depth: number;
  escalateDepth: number;
  toleranceBand: number;
  wordingHash: string;
  requireSourceCheck: boolean;
}

export function verifyCacheKey(p: VerifyCacheKeyParts): string {
  return createHash('sha256').update(canonicalJson({ v: VERIFIER_VERSION, ...p })).digest('hex');
}

export interface ItemResultCache {
  get(key: string): unknown | undefined;
  set(key: string, report: unknown): void;
}

export class FileItemCache implements ItemResultCache {
  private entries: Record<string, unknown> = {};
  private dirty = false;
  private readonly file: string | null;
  constructor(file: string | null) {
    this.file = file;
    if (file && existsSync(file)) {
      try {
        const j = JSON.parse(readFileSync(file, 'utf8')) as { version?: number; entries?: Record<string, unknown> };
        if (j.version === VERIFIER_VERSION && j.entries) this.entries = j.entries;
      } catch { this.entries = {}; }
    }
  }
  get(key: string): unknown | undefined { return this.entries[key]; }
  set(key: string, report: unknown): void { this.entries[key] = report; this.dirty = true; }
  /** Drops entries not in `keep` so the file does not grow forever as content is edited. */
  prune(keep: Set<string>): void {
    for (const k of Object.keys(this.entries)) if (!keep.has(k)) { delete this.entries[k]; this.dirty = true; }
  }
  save(): void {
    if (!this.file || !this.dirty) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify({ version: VERIFIER_VERSION, entries: this.entries }));
    this.dirty = false;
  }
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
