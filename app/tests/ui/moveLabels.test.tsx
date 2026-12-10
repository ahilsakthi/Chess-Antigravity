// Audit L1: move labels come from the game's own starting FEN, not Math.ceil(ply / 2).
import { screen, within } from '@testing-library/react';
import { AutopsyCard } from '../../src/components/coaching/AutopsyCard';
import { IronChessboard } from '../../src/components/board/IronChessboard';
import { ReviewScreen } from '../../src/screens/Review/ReviewScreen';
import { createDemoServices } from '../../src/ui/demoServices';
import { resetUiStores, useNav } from '../../src/ui/stores';
import { isWhitePly, moveLabelAtPly } from '../../src/domain/startPosition';
import { renderUi } from './helpers';

beforeEach(() => resetUiStores());
const BLACK_FEN = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 7';

async function blackStartReview() {
  const s = createDemoServices();
  const rv = await s.gameService.getReview('sample-1');
  const moves = rv.moves.slice(0, 4).map((m, i) => ({ ...m, ply: i + 1, side: i % 2 === 0 ? ('BLACK' as const) : ('WHITE' as const) }));
  const autopsies = rv.autopsies.slice(0, 1).map((a) => ({ ...a, ply: 1 }));
  const chain = [{ moveId: moves[0]!.id, ply: 1, san: moves[0]!.san, note: 'first', isRoot: false }, { moveId: moves[1]!.id, ply: 2, san: moves[1]!.san, note: 'second', isRoot: true }];
  return { s, rv: { ...rv, startingFen: BLACK_FEN, moves, autopsies, rootCauseChains: [{ terminalMoveId: moves[1]!.id, chain }], openingDebrief: rv.openingDebrief ? { ...rv.openingDebrief, exitPly: 2 } : undefined } };
}

test('helpers: parity and label for a black-to-move FEN start', () => {
  expect(isWhitePly(BLACK_FEN, 1)).toBe(false);
  expect(isWhitePly(BLACK_FEN, 2)).toBe(true);
  expect([1, 2, 3, 4].map((p) => moveLabelAtPly(BLACK_FEN, p))).toEqual(['7…', '8.', '8…', '9.']);
});

test('ReviewLayer move list starts at 7… for a black-to-move FEN game', async () => {
  const { rv } = await blackStartReview();
  renderUi(<IronChessboard mode="REVIEW" fen={BLACK_FEN} gameStatus="COMPLETED" review={rv} onAnalyse={async () => []} />);
  const list = screen.getByLabelText('Moves');
  const buttons = within(list).getAllByRole('button');
  expect(buttons[0]!.textContent).toMatch(/^7… /);
  expect(buttons[1]!.textContent).toMatch(/^8\. /);
  expect(buttons[2]!.textContent).not.toMatch(/^\d/); // black reply to move 8 carries no number
  expect(buttons[3]!.textContent).toMatch(/^9\. /);
});

test('AutopsyCard labels the move from the starting FEN', async () => {
  const { s, rv } = await blackStartReview();
  const a = rv.autopsies[0]!;
  renderUi(<AutopsyCard output={a.output} san="e5" ply={1} startingFen={BLACK_FEN} />, { services: s });
  expect(screen.getByLabelText(/Explanation for 7… e5/)).toBeTruthy();
  renderUi(<AutopsyCard output={a.output} san="Nf3" ply={2} startingFen={BLACK_FEN} />, { services: s });
  expect(screen.getByLabelText(/Explanation for 8\. Nf3/)).toBeTruthy();
});

test('ReviewScreen root-cause chain and opening debrief use the starting FEN', async () => {
  const { s, rv } = await blackStartReview();
  s.gameService.getReview = async () => rv;
  useNav.setState({ route: 'review', params: { gameId: 'sample-1' } });
  renderUi(<ReviewScreen />, { services: s });
  // the chain entry is a <strong>; the move-list button is a <button>, and the move-by-move list is its own section
  const inChain = (e: HTMLElement) => e.tagName === 'STRONG' && !e.closest('.review-moves');
  const chain = (await screen.findAllByText(new RegExp(`^7… ${rv.moves[0]!.san}$`))).filter(inChain);
  expect(chain).toHaveLength(1);
  expect(screen.getAllByText(new RegExp(`^8\\. ${rv.moves[1]!.san}$`)).filter(inChain)).toHaveLength(1);
  if (rv.openingDebrief) expect(screen.getByText(/left your opening set at move 8:/)).toBeTruthy();
});
