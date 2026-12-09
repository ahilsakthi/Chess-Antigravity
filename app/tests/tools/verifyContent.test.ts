import { createNodeEngine } from '../../src/engine/nodeEngine';
import type { UciEngine } from '../../src/shared/types';
import { checkSchema, verifyContent, type VerifyOptions } from '../../../tools/verify_content.ts';
import { offlineHttpClient } from '../../../tools/lib/http.ts';
import { HANGING_QUEEN_FEN, MATE_IN_ONE_FEN, MATE_IN_ONE_TB, endgame, exercise, makeContentDir, mockTablebase } from './helpers';

let engine: UciEngine;
beforeAll(async () => { engine = await createNodeEngine(); }, 60000);
afterAll(async () => { await engine?.quit(); });

const run = (items: unknown[], extra: Partial<VerifyOptions> = {}) => verifyContent({
  contentDir: makeContentDir(items), depth: 8, analysers: [engine], http: offlineHttpClient,
  templateCoverage: async () => ({ status: 'WARN', messages: ['no templates in fixture'] }), ...extra,
});

describe('verify_content', () => {
  it('passes a correct, engine-approved item', async () => {
    const r = await run([exercise('ok', { fen: HANGING_QUEEN_FEN, best_move: 'Nxh4', only_move: true, eval_claim: 'white_winning' }, { explanation: 'After Nxh4 White is winning: a whole queen is won.' })]);
    expect(r.items[0]!.status).toBe('PASS');
    expect(r.ok).toBe(true);
    expect(r.depth_requested).toBe(8);
  }, 60000);

  it('rejects an illegal move', async () => {
    const r = await run([exercise('illegal', { fen: HANGING_QUEEN_FEN, best_move: 'Nf6' })]);
    expect(r.items[0]!.status).toBe('FAIL');
    expect(r.items[0]!.checks.legality.status).toBe('FAIL');
    expect(r.items[0]!.checks.legality.messages.join()).toMatch(/illegal/);
    expect(r.ok).toBe(false);
  }, 60000);

  it('rejects an illegal move inside a recommended line', async () => {
    const r = await run([exercise('illegal-line', { fen: HANGING_QUEEN_FEN, best_move: 'Nxh4', line: ['Nxh4', 'Ke7', 'Nxe5', 'Qd8'] })]);
    expect(r.items[0]!.checks.legality.status).toBe('FAIL');
  }, 60000);

  it('rejects a wrong "best move"', async () => {
    const r = await run([exercise('wrong-best', { fen: HANGING_QUEEN_FEN, best_move: 'a3' })]);
    expect(r.items[0]!.status).toBe('FAIL');
    expect(r.items[0]!.checks.engine.messages.join()).toMatch(/not engine-approved.*Nxh4/);
  }, 60000);

  it('rejects an only-move claim without a 250 cp gap', async () => {
    const r = await run([exercise('not-only', {
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', best_move: 'e4', only_move: true,
    }, { pillar: 'ONLY_MOVE_GAUNTLET' })]);
    expect(r.items[0]!.checks.engine.messages.join()).toMatch(/only_move/);
    expect(r.items[0]!.status).toBe('FAIL');
  }, 60000);

  it('rejects a "wrong move" claim that is not actually a mistake', async () => {
    const r = await run([exercise('bad-wrong', { fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', best_move: 'e4', wrong_moves: ['d4'] })]);
    expect(r.items[0]!.checks.engine.messages.join()).toMatch(/"wrong" move d4/);
  }, 60000);

  it('rejects mismatched evaluation wording (structured claim and prose phrase)', async () => {
    const r = await run([
      exercise('eval-claim', { fen: HANGING_QUEEN_FEN, best_move: 'Nxh4', eval_claim: 'equal' }),
      exercise('eval-prose', { fen: HANGING_QUEEN_FEN, best_move: 'Nxh4' }, { explanation: 'Black is clearly better here.' }),
    ]);
    expect(r.items[0]!.checks.eval_wording.status).toBe('FAIL');
    expect(r.items[0]!.checks.eval_wording.messages.join()).toMatch(/"equal".*engine says/);
    expect(r.items[1]!.checks.eval_wording.status).toBe('FAIL');
    expect(r.items[1]!.checks.eval_wording.messages.join()).toMatch(/Black is clearly better/);
  }, 60000);

  it('rejects SAN in prose that is not in any verified line', async () => {
    const r = await run([exercise('prose-san', { fen: HANGING_QUEEN_FEN, best_move: 'Nxh4' }, { explanation: 'Nxh4 wins, and later Qxd8 follows.' })]);
    expect(r.items[0]!.checks.legality.messages.join()).toMatch(/Qxd8/);
  }, 60000);

  it('rejects disallowed licences and missing sources', async () => {
    const r = await run([exercise('lic', { fen: HANGING_QUEEN_FEN, best_move: 'Nxh4' }, { license: 'CC-BY-NC', source: '' })]);
    expect(r.items[0]!.checks.licence.status).toBe('FAIL');
  }, 60000);

  it('marks tablebase SKIPPED_OFFLINE without network (item pending, run still ok)', async () => {
    const r = await run([endgame('tb-offline')]);
    expect(r.items[0]!.checks.tablebase.status).toBe('SKIPPED_OFFLINE');
    expect(r.items[0]!.status).toBe('PASS_PENDING_TABLEBASE');
    expect(r.ok).toBe(true);
  }, 60000);

  it('fails with --require-tablebase when the tablebase is unreachable or errors', async () => {
    const off = await run([endgame('tb-req-off')], { requireTablebase: true });
    expect(off.items[0]!.status).toBe('FAIL');
    expect(off.ok).toBe(false);
    const http = mockTablebase('fail500');
    const err = await run([endgame('tb-req-500')], { requireTablebase: true, http, tablebaseRetry429Ms: 0 });
    expect(http.calls.length).toBe(1);
    expect(err.items[0]!.checks.tablebase.status).toBe('FAIL');
  }, 60000);

  it('fails when the mocked tablebase contradicts the claim', async () => {
    const http = mockTablebase({ [MATE_IN_ONE_FEN.split(' ')[0]!]: { category: 'draw', dtz: 0, moves: [{ uci: 'h1h8', san: 'Rh8#', category: 'draw' }] } });
    const r = await run([endgame('tb-mismatch')], { requireTablebase: true, http });
    expect(r.items[0]!.checks.tablebase.messages.join()).toMatch(/claimed WIN but tablebase says draw/);
    expect(r.ok).toBe(false);
  }, 60000);

  it('passes with a mocked tablebase confirmation under --require-tablebase', async () => {
    const http = mockTablebase({ [MATE_IN_ONE_FEN.split(' ')[0]!]: MATE_IN_ONE_TB });
    const r = await run([endgame('tb-ok')], { requireTablebase: true, http });
    expect(r.items[0]!.status).toBe('PASS');
    expect(r.items[0]!.positions[0]!.tablebase?.best_moves).toContain('h1h8');
    expect(http.calls[0]!.url).toMatch(/^https:\/\/tablebase\.lichess\.ovh\/standard\?fen=/);
  }, 60000);

  it('rejects a tablebase claim on a position with more than 7 pieces', async () => {
    const r = await run([endgame('tb-big', { fen: HANGING_QUEEN_FEN, best_move: 'Nxh4' })]);
    expect(r.items[0]!.checks.tablebase.messages.join()).toMatch(/must be ≤ 7/);
  }, 60000);

  it('checks blind-visualisation preludes for legality and analyses the final position', async () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const good = exercise('blind', { fen: start, prelude: ['e4', 'e5', 'Nf3', 'Qh4'], best_move: 'Nxh4' }, { pillar: 'BLIND_VISUALISATION' });
    const bad = exercise('blind-bad', { fen: start, prelude: ['e4', 'e5', 'Nf3', 'Qh5'], best_move: 'Nxh4' }, { pillar: 'BLIND_VISUALISATION' });
    const r = await run([good, bad]);
    expect(r.items[0]!.status).toBe('PASS');
    expect(r.items[1]!.status).toBe('FAIL');
  }, 60000);

  it('reports load errors (duplicate ids) as a failure', async () => {
    const it1 = exercise('dup', { fen: HANGING_QUEEN_FEN, best_move: 'Nxh4' });
    const r = await run([it1, it1]);
    expect(r.global_checks.load.status).toBe('FAIL');
    expect(r.ok).toBe(false);
  }, 60000);
});

describe('verify_content schema: endgames too large for the tablebase', () => {
  const big = '6k1/ppp5/8/PPP5/8/8/8/6K1 w - - 0 1';
  const doc = (pos: Record<string, unknown>) => endgame('big', { fen: big, best_move: 'b6', tablebase: undefined, ...pos }) as never;
  it('needs an eval_claim instead of a tablebase claim', () => {
    expect(checkSchema(doc({})).join()).toMatch(/eval_claim/);
    expect(checkSchema(doc({ eval_claim: 'white_winning' }))).toEqual([]);
  });
  it('still demands a tablebase claim for a probe-able position', () => {
    expect(checkSchema(doc({ fen: '7K/8/k1P5/7p/8/8/8/8 w - - 0 1', best_move: 'c7' })).join()).toMatch(/tablebase claim/);
  });
});
