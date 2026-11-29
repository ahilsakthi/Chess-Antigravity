import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeEngine } from '../../src/engine/nodeEngine';
import type { UciEngine } from '../../src/shared/types';
import { verifyContent } from '../../../tools/verify_content.ts';
import { buildContent, SIGN_OFF, StrictBuildError } from '../../../tools/build_content.ts';
import { verifyEndgames } from '../../../tools/verify_endgames.ts';
import { offlineHttpClient } from '../../../tools/lib/http.ts';
import { HANGING_QUEEN_FEN, MATE_IN_ONE_FEN, MATE_IN_ONE_TB, endgame, exercise, makeContentDir, mockTablebase } from './helpers';

let engine: UciEngine;
beforeAll(async () => { engine = await createNodeEngine(); }, 60000);
afterAll(async () => { await engine?.quit(); });

describe('build_content', () => {
  it('packs only items that passed verify_content, and drops stale ones', async () => {
    const items = [
      exercise('good', { fen: HANGING_QUEEN_FEN, best_move: 'Nxh4' }),
      exercise('bad', { fen: HANGING_QUEEN_FEN, best_move: 'a3' }),
      endgame('pending'),
    ];
    const dir = makeContentDir(items);
    const report = await verifyContent({ contentDir: dir, depth: 8, analysers: [engine], http: offlineHttpClient, templateCoverage: async () => ({ status: 'WARN', messages: [] }) });
    const reportPath = join(dir, 'verify_report.json');
    writeFileSync(reportPath, JSON.stringify(report));
    const out = join(mkdtempSync(join(tmpdir(), 'gmf-gen-')), 'content.json');

    const res = buildContent({ contentDir: dir, reportPath, out });
    expect(res.content_items.map((c) => c.id).sort()).toEqual(['good', 'pending']);
    expect(res.excluded).toEqual([{ id: 'bad', reason: 'FAILED_VERIFICATION' }]);
    expect(res.content_items.every((c) => c.quality_signed_off_by === SIGN_OFF && c.published === 1 && c.rights_reviewed === 1)).toBe(true);
    expect(res.middlegame_exercises).toHaveLength(1);
    expect(res.middlegame_exercises[0]!.solution_tree.best_move_uci).toBe('f3h4');
    const pend = res.content_items.find((c) => c.id === 'pending')!;
    expect((pend.body.positions as Array<Record<string, unknown>>)[0]!.result_verification).toBe('ENGINE_VERIFIED_TABLEBASE_PENDING');
    expect(JSON.parse(readFileSync(out, 'utf8')).counts.content_items).toBe(2);

    // strict mode (release gate) refuses to build while anything is excluded / pending / missing
    expect(() => buildContent({ contentDir: dir, reportPath, out, strict: true, write: false })).toThrow(StrictBuildError);

    // editing an item after verification makes its report entry stale
    const edited = [{ ...items[0], explanation: 'Edited after verification.' }, items[1], items[2]];
    writeFileSync(join(dir, 'middlegame', 'fixture.json'), JSON.stringify({ schema: 'gmf-content/1', items: edited }));
    const stale = buildContent({ contentDir: dir, reportPath, out, write: false });
    expect(stale.excluded.find((x) => x.id === 'good')?.reason).toMatch(/STALE/);
  }, 60000);

  it('emits tablebase_verified rows from MATCH results of verify_endgames', async () => {
    const dir = makeContentDir([endgame('kr-mate')]);
    const tb = await verifyEndgames({ contentDir: dir, http: mockTablebase({ [MATE_IN_ONE_FEN.split(' ')[0]!]: MATE_IN_ONE_TB }), mode: 'online' });
    expect(tb.summary).toEqual({ positions: 1, match: 1, mismatch: 0, pending: 0 });
    const tbPath = join(dir, 'tablebase_results.json');
    writeFileSync(tbPath, JSON.stringify(tb));
    const report = await verifyContent({ contentDir: dir, depth: 8, analysers: [engine], http: offlineHttpClient, templateCoverage: async () => ({ status: 'PASS', messages: [] }) });
    const reportPath = join(dir, 'verify_report.json');
    writeFileSync(reportPath, JSON.stringify(report));
    const res = buildContent({ contentDir: dir, reportPath, tablebasePath: tbPath, out: join(dir, 'out.json'), write: false });
    expect(res.tablebase_verified).toEqual([{ fen_normalized: 'k7/8/1K6/8/8/8/8/7R w - -', wdl: 2, dtz: 1, best_moves: ['h1h8', 'h1h7'], verified_at: tb.generated_at }]);

    const offline = await verifyEndgames({ contentDir: dir, http: offlineHttpClient, mode: 'offline' });
    expect(offline.summary.pending).toBe(1);
  }, 60000);
});
