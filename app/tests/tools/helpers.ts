// Fixture helpers for tool tests: tiny content dirs + mock tablebase HttpClient.
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HttpClient, HttpRequest } from '../../src/shared/platform';

const WORDING = fileURLToPath(new URL('../../../content/eval_wording.json', import.meta.url));

export const OWN = { source: 'Grandmaster Forge original (test fixture)', license: 'OWN-WORK' };

/** Black queen on h4 can be taken by the f3 knight. */
export const HANGING_QUEEN_FEN = 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
/** White to mate in one with Rh8#. */
export const MATE_IN_ONE_FEN = 'k7/8/1K6/8/8/8/8/7R w - - 0 1';

export function exercise(id: string, pos: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    id, kind: 'MIDDLEGAME_EXERCISE', title: id, ...OWN, pillar: 'PIECE_IMPROVEMENT', difficulty_rating: 1200,
    prompt: 'Find the best move.', explanation: 'Take the free material.', ...extra,
    positions: [{ id: 'p1', side_to_move: 'WHITE', ...pos }],
  };
}

export function endgame(id: string, pos: Record<string, unknown> = {}) {
  return {
    id, kind: 'ENDGAME_LESSON', title: id, ...OWN, goal: 'WIN', theme: 'mate', explanation: 'The rook mates on the back rank.',
    positions: [{ id: 'p1', fen: MATE_IN_ONE_FEN, side_to_move: 'WHITE', best_move: 'Rh8#', tablebase: { expected: 'WIN' }, ...pos }],
  };
}

export function makeContentDir(items: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'gmf-content-'));
  copyFileSync(WORDING, join(dir, 'eval_wording.json'));
  mkdirSync(join(dir, 'middlegame'));
  writeFileSync(join(dir, 'middlegame', 'fixture.json'), JSON.stringify({ schema: 'gmf-content/1', items }));
  return dir;
}

/** Mock Lichess tablebase: answers from a table keyed by the board part of the FEN. */
export function mockTablebase(answers: Record<string, unknown> | 'fail500' | 'throw'): HttpClient & { calls: HttpRequest[] } {
  const calls: HttpRequest[] = [];
  return {
    calls,
    async request(req) {
      calls.push(req);
      if (answers === 'throw') throw new Error('ECONNREFUSED');
      if (answers === 'fail500') return { status: 500, headers: {}, body: 'boom' };
      const fen = decodeURIComponent(new URL(req.url).searchParams.get('fen') ?? '');
      const a = answers[fen.split(' ')[0]!];
      return a ? { status: 200, headers: {}, body: JSON.stringify(a) } : { status: 404, headers: {}, body: '{}' };
    },
  };
}

export const MATE_IN_ONE_TB = {
  category: 'win', dtz: 1,
  moves: [{ uci: 'h1h8', san: 'Rh8#', category: 'loss', dtz: 0 }, { uci: 'h1h7', san: 'Rh7', category: 'loss', dtz: -2 }],
};
