// Content seeding (BRD §3.10, FR-MID-08, FR-END-01, FR-OPEN-02).
import generated from '../../src/generated/content.json';
import { attachOpeningBriefings, ecoInSpec, isPublishable, seedContent, type SeedBundle } from '../../src/data/seedContent';
import { importRepertoirePgn, createRepertoire } from '../../src/domain/srsScheduler';
import { freshDb } from '../shared/testDb';
import { FakeTime, seqIds } from './helpers';

const bundle = generated as unknown as SeedBundle;
const count = async (db: Awaited<ReturnType<typeof freshDb>>, sql: string) => Number((await db.get<{ c: number }>(sql))?.c ?? 0);

describe('seedContent', () => {
  it('loads every verified item, exercises and only real tablebase rows; idempotent', async () => {
    const db = await freshDb();
    const time = new FakeTime();
    const r = await seedContent(db, { time });
    expect(r.contentItems).toBe(bundle.content_items.length);
    expect(r.published).toBe(bundle.content_items.filter(isPublishable).length);
    expect(await count(db, 'SELECT COUNT(*) AS c FROM content_items WHERE published = 1')).toBe(r.published);
    expect(await count(db, 'SELECT COUNT(*) AS c FROM middlegame_exercises')).toBe(bundle.middlegame_exercises.length);
    // This build has no Syzygy MATCH rows: nothing is written to tablebase_verified (FR-END-01 honesty).
    expect(await count(db, 'SELECT COUNT(*) AS c FROM tablebase_verified')).toBe(bundle.tablebase_verified.length);
    // Every published row satisfies the DB CHECK and carries the sign-off.
    expect(await count(db, "SELECT COUNT(*) AS c FROM content_items WHERE published = 1 AND (rights_reviewed != 1 OR quality_signed_off_by != 'CLAUDE+ENGINE_VERIFIED')")).toBe(0);
    const again = await seedContent(db, { time });
    expect(again.skippedUnchanged).toBe(true);
    const forced = await seedContent(db, { time, force: true });
    expect(forced.skippedUnchanged).toBe(false);
    expect(await count(db, 'SELECT COUNT(*) AS c FROM content_items')).toBe(bundle.content_items.length);
  });

  it('never publishes unverified items or loads their exercises; seeds real tablebase rows', async () => {
    const db = await freshDb();
    const ex = bundle.middlegame_exercises[0]!;
    const item = bundle.content_items.find((c) => c.id === ex.content_item_id)!;
    const failing = { ...item, body: { ...item.body, verification: { status: 'FAIL' } } };
    const noRights = { ...bundle.content_items[1]!, id: 'no-rights', rights_reviewed: 0, published: 1 };
    const tb = { fen_normalized: '8/8/8/4k3/8/8/8/4K2Q w - -', wdl: 2, dtz: 19, best_moves: ['h1c6'], verified_at: '2026-11-22T00:00:00Z' };
    const r = await seedContent(db, { bundle: { ...bundle, generated_at: 'x', content_items: [failing, noRights], middlegame_exercises: [ex], tablebase_verified: [tb] } });
    expect(r.published).toBe(0);
    expect(r.unpublished).toEqual([failing.id, 'no-rights']);
    expect(await count(db, 'SELECT COUNT(*) AS c FROM content_items WHERE published = 1')).toBe(0);
    expect(await count(db, 'SELECT COUNT(*) AS c FROM middlegame_exercises')).toBe(0);
    expect(await db.get('SELECT wdl, dtz FROM tablebase_verified WHERE fen_normalized = ?', [tb.fen_normalized])).toEqual({ wdl: 2, dtz: 19 });
  });

  it('ECO ranges', () => {
    expect(ecoInSpec('C88', 'C84-C99')).toBe(true);
    expect(ecoInSpec('C60', 'C84-C99')).toBe(false);
    expect(ecoInSpec('B14', 'B14')).toBe(true);
    expect(ecoInSpec('D14', 'B10-B19')).toBe(false);
  });

  it('attaches opening briefings to repertoire nodes by FEN or ECO, never overwriting', async () => {
    const db = await freshDb();
    const time = new FakeTime();
    const ids = seqIds('rep');
    await seedContent(db, { time });
    const repId = await createRepertoire(db, ids, time, { name: 'Spanish', color: 'WHITE', coverage: 'WHITE_ALL', arsenalType: 'CLASSICAL_PRIMARY' });
    await importRepertoirePgn(db, ids, time, repId, '[ECO "C88"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *');
    expect(await attachOpeningBriefings(db)).toBe(1); // ECO C88 ∈ C84-C99 → the shallowest White move gets the Closed Spanish card
    const node = await db.get<{ san: string; concept_briefing: string }>('SELECT san, concept_briefing FROM repertoire_nodes WHERE repertoire_id = ? AND is_player_move = 1 ORDER BY ply LIMIT 1', [repId]);
    const b = JSON.parse(node!.concept_briefing) as { summary: string; source_content_id: string; pawn_breaks: string[] };
    expect(node!.san).toBe('e4');
    expect(b.source_content_id).toBe('briefing-ruy-lopez-closed');
    expect(b.summary).toMatch(/Ruy Lopez/);
    expect(b.pawn_breaks.length).toBeGreaterThan(0);
    expect(await attachOpeningBriefings(db)).toBe(0); // idempotent, never overwrites

    // FEN match (no ECO header): the node played FROM the briefing position gets that briefing.
    const db2 = await freshDb();
    await seedContent(db2, { time });
    const rep2 = await createRepertoire(db2, ids, time, { name: 'Closed Spanish', color: 'WHITE', coverage: 'WHITE_ALL', arsenalType: 'BULLETPROOF_SOLID' });
    const line = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O', 'h3'];
    await importRepertoirePgn(db2, ids, time, rep2, `${line.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${m}` : m)).join(' ')} *`);
    expect(await attachOpeningBriefings(db2)).toBe(1);
    const h3 = await db2.get<{ concept_briefing: string }>("SELECT concept_briefing FROM repertoire_nodes WHERE repertoire_id = ? AND san = 'h3'", [rep2]);
    expect(JSON.parse(h3!.concept_briefing).source_content_id).toBe('briefing-ruy-lopez-closed');
  });
});
