// C-2: tolerance-band escalation, ucinewgame-per-search determinism, item cache, consistent only-move check.
// Uses a scripted fake analyser (no engine) so every branch is exercised exactly and fast.
import type { AnalysisResult } from '../../src/shared/types';
import { verifyContent, type VerifyOptions } from '../../../tools/verify_content.ts';
import { FileItemCache, verifyCacheKey } from '../../../tools/lib/verifyCache.ts';
import { winProb } from '../../../tools/lib/chess.ts';
import { offlineHttpClient } from '../../../tools/lib/http.ts';
import { HANGING_QUEEN_FEN, exercise, makeContentDir } from './helpers';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BEST = 'f3h4';   // Nxh4 (the authored best_move)
const OTHER = 'f3e5';  // Nxe5 (what the fake engine prefers)
const C1 = 100;

/** cp for the second move so that winProb(C1) − winProb(cp) ≈ dW (bisection; winProb is monotonic). */
function cpForDw(dW: number): number {
  let lo = -1000, hi = C1;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (winProb(C1) - winProb(mid) > dW) lo = mid; else hi = mid; }
  return Math.round((lo + hi) / 2);
}
const line = (move: string, cp: number, multipv: number) => ({ moves: [move], cp, mate: null, depth: 0, multipv });

interface Script { (fen: string, depth: number, multiPv: number): Array<ReturnType<typeof line>> }
function fake(script: Script) {
  const calls: Array<{ depth: number; multiPv: number }> = [];
  let newGames = 0;
  return {
    calls,
    get newGames() { return newGames; },
    async newGame() { newGames++; },
    async analyse(fen: string, l: { depth: number; multiPv: number }): Promise<AnalysisResult> {
      calls.push({ depth: l.depth, multiPv: l.multiPv });
      return { fen, lines: script(fen, l.depth, l.multiPv), depth: l.depth, engine: 'STOCKFISH_WASM' } as unknown as AnalysisResult;
    },
  };
}

const item = (id = 'band', extra: Record<string, unknown> = {}) => exercise(id, { fen: HANGING_QUEEN_FEN, best_move: 'Nxh4', ...extra });
const run = (items: unknown[], an: ReturnType<typeof fake>, extra: Partial<VerifyOptions> = {}) => verifyContent({
  contentDir: makeContentDir(items), depth: 10, analysers: [an], http: offlineHttpClient,
  templateCoverage: async () => ({ status: 'WARN', messages: [] }), ...extra,
});

describe('verify_content determinism (C-2)', () => {
  it('re-verifies a borderline ΔW (3.3% vs the 3% threshold) at the escalation depth, and the deeper verdict passes it', async () => {
    const an = fake((_f, depth) => [line(OTHER, C1, 1), line(BEST, cpForDw(depth >= 16 ? 1.0 : 3.3), 2)]);
    const r = await run([item()], an);
    expect(r.items[0]!.status).toBe('PASS');
    expect(r.escalations).toBe(1);
    expect(an.calls.some((c) => c.depth === 16)).toBe(true);
    expect(r.items[0]!.warnings.join()).toMatch(/within ±0.5 of 3% → re-verified at depth 16/);
    expect(r.determinism?.escalate_depth).toBe(16);
  });

  it('a borderline pass at base depth that fails deeper is rejected (no flip-flop: the deeper verdict decides)', async () => {
    const an = fake((_f, depth) => [line(OTHER, C1, 1), line(BEST, cpForDw(depth >= 16 ? 4.5 : 2.8), 2)]);
    const r = await run([item()], an);
    expect(r.items[0]!.status).toBe('FAIL');
    expect(r.items[0]!.checks.engine.messages.join()).toMatch(/not engine-approved/);
    expect(r.escalations).toBe(1);
  });

  it('does not escalate when ΔW is clearly outside the band', async () => {
    const an = fake(() => [line(OTHER, C1, 1), line(BEST, cpForDw(6), 2)]);
    const r = await run([item()], an);
    expect(r.items[0]!.status).toBe('FAIL');
    expect(r.escalations).toBe(0);
    expect(an.calls.every((c) => c.depth === 10)).toBe(true);
  });

  it('tolerance band and escalation depth are configurable', async () => {
    const an = fake((_f, depth) => [line(OTHER, C1, 1), line(BEST, cpForDw(depth >= 12 ? 1.0 : 3.9), 2)]);
    const narrow = await run([item()], an, { toleranceBand: 0.5 }); // 3.9 is outside ±0.5 → fails without escalation
    expect(narrow.items[0]!.status).toBe('FAIL');
    const wide = await run([item()], fake((_f, depth) => [line(OTHER, C1, 1), line(BEST, cpForDw(depth >= 12 ? 1.0 : 3.9), 2)]), { toleranceBand: 1, escalateDepth: 12 });
    expect(wide.items[0]!.status).toBe('PASS');
  });

  it('clears engine state (ucinewgame) before EVERY search', async () => {
    const an = fake(() => [line(BEST, C1, 1), line(OTHER, C1 - 200, 2)]);
    await run([item('d1'), item('d2')], an);
    expect(an.calls.length).toBeGreaterThan(1);
    expect(an.newGames).toBe(an.calls.length);
  });

  it('only_move uses ONE consistent search: no "rank 1 yet not PV1" contradiction (om-guard-g2)', async () => {
    // MultiPV-2 search does not list the best move (as seen with hash-polluted CI runs); the MultiPV-4 search does.
    const an = fake((_f, _d, mpv) => (mpv <= 2
      ? [line(OTHER, -300, 1), line('a2a3', -320, 2)]
      : [line(BEST, 100, 1), line(OTHER, -300, 2), line('a2a3', -320, 3), line('b2b3', -330, 4)]));
    const r = await run([item('om', { only_move: true })], an);
    // The authored pillar rule needs ONLY_MOVE_GAUNTLET; schema is irrelevant to what we assert here.
    const msgs = r.items[0]!.checks.engine.messages.join('\n');
    expect(msgs).not.toMatch(/not engine PV1/);
    expect(msgs).toMatch(/only-move gap 400 cp/);
  });

  it('only_move failure message reports PV1/PV2 from the same search', async () => {
    const an = fake((_f, _d, mpv) => (mpv <= 2
      ? [line(OTHER, 100, 1), line(BEST, 50, 2)]
      : [line(OTHER, 100, 1), line(BEST, 50, 2), line('a2a3', -20, 3), line('b2b3', -30, 4)]));
    const r = await run([item('om-bad', { only_move: true })], an);
    expect(r.items[0]!.checks.engine.messages.join()).toMatch(/not engine PV1 \(PV1 Nxe5 100 cp, PV2 Nxh4 50 cp; MultiPV 2 search/);
  });
});

describe('verify_content item cache (C-2)', () => {
  it('reuses PASS reports for unchanged content + engine + settings, never FAIL or pending ones', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gmf-vcache-'));
    const cache = new FileItemCache(join(dir, 'c.json'));
    const good = item('cache-good');
    const bad = item('cache-bad', { best_move: 'a3' });
    const script: Script = (_f, _d, _m) => [line(BEST, C1, 1), line(OTHER, C1 - 200, 2)];
    const contentDir = makeContentDir([good, bad]);
    const base = { contentDir, depth: 10, http: offlineHttpClient, templateCoverage: async () => ({ status: 'WARN' as const, messages: [] }), itemCache: cache, engineId: 'engine-A' };

    const an1 = fake(script);
    const r1 = await verifyContent({ ...base, analysers: [an1] });
    expect(r1.cache).toEqual({ item_hits: 0, item_misses: 2 });
    const n1 = an1.calls.length;
    cache.save();

    const an2 = fake(script);
    const r2 = await verifyContent({ ...base, analysers: [an2], itemCache: new FileItemCache(join(dir, 'c.json')) });
    expect(r2.cache).toEqual({ item_hits: 1, item_misses: 1 });          // good hit; bad (FAIL) recomputed
    expect(an2.calls.length).toBeLessThan(n1);
    expect(r2.items.map((i) => i.status)).toEqual(r1.items.map((i) => i.status));

    // A different Stockfish build invalidates every entry.
    const an3 = fake(script);
    const r3 = await verifyContent({ ...base, analysers: [an3], itemCache: new FileItemCache(join(dir, 'c.json')), engineId: 'engine-B' });
    expect(r3.cache).toEqual({ item_hits: 0, item_misses: 2 });
  });

  it('cache key changes with content hash, engine, depth, band and wording table', () => {
    const k = (o: Partial<Parameters<typeof verifyCacheKey>[0]> = {}) => verifyCacheKey({ itemHash: 'h', engineId: 'e', depth: 24, escalateDepth: 30, toleranceBand: 0.5, wordingHash: 'w', requireSourceCheck: false, ...o });
    const base = k();
    expect(k()).toBe(base);
    for (const o of [{ itemHash: 'h2' }, { engineId: 'e2' }, { depth: 18 }, { escalateDepth: 28 }, { toleranceBand: 1 }, { wordingHash: 'w2' }, { requireSourceCheck: true }]) expect(k(o)).not.toBe(base);
  });
});
