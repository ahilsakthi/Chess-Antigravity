// L-8: tablebase_results.json notes must not reuse the first position's error URL for later positions.
import { verifyEndgames } from '../../../tools/verify_endgames.ts';
import { offlineHttpClient } from '../../../tools/lib/http.ts';
import { endgame, makeContentDir } from './helpers';

describe('verify_endgames offline notes (L-8)', () => {
  it('each PENDING row names only its own position; no row reuses the first position error URL', async () => {
    const dir = makeContentDir([
      endgame('eg-one'),
      endgame('eg-two', { fen: 'k7/2Q5/8/1K6/8/8/8/8 w - - 0 1', best_move: 'Qg7' }),
      endgame('eg-three', { fen: '8/8/8/4k3/8/8/8/4K2Q w - - 0 1', best_move: 'Qc6' }),
    ]);
    const res = await verifyEndgames({ contentDir: dir, http: offlineHttpClient, mode: 'offline' });
    expect(res.summary.pending).toBe(3);
    const [a, b, c] = res.results;
    const first = encodeURIComponent('k7/8/1K6/8/8/8/8/7R w - -');
    for (const r of [a!, b!, c!]) {
      expect(r.note).not.toContain(first);                       // no URL-encoded FEN of the first position anywhere
      expect(r.note).not.toMatch(/https?:\/\//);                 // and no URLs at all
      expect(r.note).toContain('network unavailable');
      expect(r.note).toContain(r.fen_normalized);                // each note names its OWN position
    }
    expect(b!.note).not.toBe(c!.note);
  });
});
