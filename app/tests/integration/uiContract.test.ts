// The UI contract additions (app/src/ui/services.ts) on the REAL services: OTB import, PGN export, Bridge cap guard,
// trap alerts / model games and the puzzle-pack progress object.
import { createNodeEngine } from '../../src/engine/nodeEngine';
import { EngineBridge } from '../../src/engine/engineBridge';
import { openSqlJsDb } from '../../src/data/sqljsDb';
import { createRealServices, type RealServicesDeps } from '../../src/integration/realServices';
import { importRepertoirePgn, createRepertoire } from '../../src/domain/srsScheduler';
import type { UciEngine } from '../../src/shared/types';
import { freshDb } from '../shared/testDb';
import { FakeTime, MemorySecretStore, seqIds } from '../data/helpers';

let eng: UciEngine;
beforeAll(async () => { eng = await createNodeEngine(); }, 60000);
afterAll(async () => { await eng.quit(); });

const GOOD = '[Event "Club night"]\n[Date "2026.11.20"]\n[White "Ahil"]\n[Black "Opponent"]\n[Result "1-0"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0\n';
const LIVE = GOOD.replace('[Result "1-0"]', '[Result "*"]').replace(' 1-0\n', ' *\n');

async function boot(exported: Array<{ name: string; text: string }> = []) {
  const db = await freshDb();
  const time = new FakeTime();
  const ids = seqIds('c');
  const deps: RealServicesDeps = {
    db, engine: new EngineBridge({ wasm: async () => eng }), secrets: new MemorySecretStore(), time, ids,
    http: { async request() { return { status: 404, headers: {}, body: '' }; } }, connectivity: { isOnline: async () => false },
    openBytes: (b) => openSqlJsDb(b), timers: { setInterval: () => 1, clearInterval: () => undefined },
    benchmarkOptions: { nodes: 20_000, maxMs: 2000 }, analyseOnStart: false, maintenanceOnStart: false,
    exportFile: async (bytes, fileName) => { exported.push({ name: fileName, text: new TextDecoder().decode(bytes) }); return { ok: true, via: 'share' }; },
  };
  const H = await createRealServices(deps);
  return { H, db, time, ids };
}

describe('real services: UI contract additions', () => {
  it('OTB import (FR-LICH-05): finished games only, duplicates are no-ops, side found by colour or name', async () => {
    const { H } = await boot();
    const s = H.services;
    const r = await s.lichess.importPgn(GOOD, { playerColor: 'WHITE' });
    expect(r).toMatchObject({ imported: 1, duplicates: 0, errors: [] });
    expect(r.gameIds).toHaveLength(1);
    expect(await s.lichess.importPgn(GOOD, { playerName: 'ahil' })).toMatchObject({ imported: 0, duplicates: 1 });
    const live = await s.lichess.importPgn(LIVE, { playerColor: 'WHITE' });
    expect(live.imported).toBe(0);
    expect(live.errors[0]!.message).toMatch(/no final result/i); // Invariant 5
    const noSide = await s.lichess.importPgn(GOOD.replace('Ahil', 'Someone'), {});
    expect(noSide.imported).toBe(0);
    expect(noSide.errors[0]!.message).toMatch(/which side you played/i);
    expect((await s.gameService.listGames()).some((g) => g.source === 'OTB_PGN_UPLOAD')).toBe(true);
    await H.idle();
    H.dispose();
  }, 60000);

  it('PGN export (FR-LICH-10): a finished game goes through files.exportGamePgn; unfinished / unknown games are refused', async () => {
    const exported: Array<{ name: string; text: string }> = [];
    const { H } = await boot(exported);
    const s = H.services;
    const id = (await s.lichess.importPgn(GOOD, { playerColor: 'WHITE' })).gameIds[0]!;
    const out = await s.files.exportGamePgn(id);
    expect(out).toMatchObject({ ok: true, via: 'share' });
    expect(out.fileName).toMatch(/^game-2026-11-20-[A-Za-z0-9]+\.pgn$/);
    expect(exported[0]!.text).toMatch(/\[Black "Opponent"\]/);
    expect(exported[0]!.text).toMatch(/Qxf7#/);
    expect((await s.files.exportGamePgn('nope')).ok).toBe(false);
    await H.idle();
    H.dispose();
  }, 60000);

  it('Bridge: ending before 15 moves each is refused and leaves the game active', async () => {
    const { H } = await boot();
    const g = await H.services.gameService.createGame({ mode: 'BRIDGE', engineProfile: 'LADDER_CLUB_PLUS', playerColor: 'WHITE', timeControl: { initialSec: 900, incrementSec: 10, preset: '15+10' } });
    await expect(H.services.gameService.endBridgeAtCap(g.id)).rejects.toMatchObject({ code: 'BRIDGE_CAP_NOT_REACHED' });
    expect((await H.services.gameService.getActiveGame())?.id).toBe(g.id);
    await H.services.gameService.resign(g.id);
    await H.idle();
    H.dispose();
  }, 60000);

  it('trap alerts and model games come from the arsenal + shipped briefings; SRS cards carry the traps', async () => {
    const { H, db, ids, time } = await boot();
    const rep = await createRepertoire(db, ids, time, { name: 'Spanish', color: 'WHITE', coverage: 'WHITE_ALL', arsenalType: 'CLASSICAL_PRIMARY' });
    await importRepertoirePgn(db, ids, time, rep, '[ECO "C88"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *');
    const { attachOpeningBriefings } = await import('../../src/data/seedContent');
    await attachOpeningBriefings(db);
    const alerts = await H.services.training.openings.trapAlerts();
    expect(alerts.length).toBeGreaterThan(0);
    expect((await H.services.training.openings.trapAlerts(rep)).every((a) => a.arsenalId === rep)).toBe(true);
    const models = await H.services.training.openings.modelGames(alerts[0]!.nodeId);
    expect(models.length).toBeGreaterThan(0);
    H.dispose();
  }, 60000);

  it('puzzle pack progress object and reminders are reachable from the contract', async () => {
    const { H } = await boot();
    expect(H.services.puzzlePack.progress()).toMatchObject({ status: 'IDLE' }); // no pack source configured here
    const unsub = H.services.puzzlePack.subscribe(() => undefined);
    unsub();
    await expect(H.services.syncReminders(false)).resolves.toBeUndefined();
    H.dispose();
  }, 60000);
});
