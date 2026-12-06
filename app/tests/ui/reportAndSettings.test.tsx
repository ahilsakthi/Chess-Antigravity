import { fireEvent, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AutopsyCard } from '../../src/components/coaching/AutopsyCard';
import { SettingsScreen } from '../../src/screens/Settings/SettingsScreen';
import { ReviewScreen } from '../../src/screens/Review/ReviewScreen';
import { createDemoServices } from '../../src/ui/demoServices';
import { resetUiStores, useNav } from '../../src/ui/stores';
import { renderUi } from './helpers';

beforeEach(() => resetUiStores());

test('"Report this explanation" calls the coach service with the template ids', async () => {
  const s = createDemoServices();
  const review = await s.gameService.getReview('sample-1');
  const a = review.autopsies[0]!;
  const onReport = vi.fn(async () => undefined);
  renderUi(<AutopsyCard output={a.output} moveId={a.moveId} san={a.san} ply={a.ply} onReport={onReport} />, { services: s });
  fireEvent.click(screen.getByRole('button', { name: /report this explanation/i }));
  fireEvent.click(screen.getByLabelText(/hard to understand/i));
  fireEvent.click(screen.getByRole('button', { name: /send report/i }));
  await waitFor(() => expect(onReport).toHaveBeenCalledWith({ moveId: a.moveId, templateIds: a.output.rendered.template_ids, note: 'Hard to understand' }));
  expect(await screen.findByText(/report saved/i)).toBeTruthy();
});

test('explanations are plain text: no glossary pop-ups or inline definitions (D-25)', async () => {
  const s = createDemoServices();
  const review = await s.gameService.getReview('sample-1');
  renderUi(<AutopsyCard output={review.autopsies[0]!.output} />, { services: s });
  expect(screen.queryAllByRole('note')).toHaveLength(0);
  expect(document.querySelector('.term-word, .term-def')).toBeNull();
});

test('Review screen wires the report button to coach.reportExplanation', async () => {
  const s = createDemoServices();
  const spy = vi.spyOn(s.coach, 'reportExplanation');
  useNav.setState({ route: 'review', params: { gameId: 'sample-1' } });
  renderUi(<ReviewScreen />, { services: s });
  fireEvent.click(await screen.findByRole('button', { name: /report this explanation/i }));
  fireEvent.click(screen.getByRole('button', { name: /send report/i }));
  await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
  expect(await s.coach.pendingReports()).toBe(1);
});

test('delete all data requires explicit confirmation', async () => {
  const s = createDemoServices();
  const del = vi.spyOn(s.backup, 'deleteAllData');
  renderUi(<SettingsScreen />, { services: s });
  fireEvent.click(await screen.findByRole('button', { name: /delete all data/i }));
  expect(del).not.toHaveBeenCalled();
  const confirm = screen.getByRole('button', { name: /delete everything/i }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(confirm);
  expect(del).not.toHaveBeenCalled();
  // Cancel keeps data
  fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
  expect(del).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /delete all data/i }));
  fireEvent.change(screen.getByLabelText(/type delete to confirm/i), { target: { value: 'DELETE' } });
  fireEvent.click(screen.getByRole('button', { name: /delete everything/i }));
  await waitFor(() => expect(del).toHaveBeenCalledTimes(1));
  expect(await screen.findByText(/all data deleted/i)).toBeTruthy();
});

test('a stuck Lichess game lock shows in Settings and can be lifted only through the service', async () => {
  const s = createDemoServices();
  let locked = true;
  s.lichess.liveGameLock = async () => ({ locked, reason: 'A Lichess game you started has not been confirmed as finished.' });
  const clear = vi.fn(async (opts?: { confirmedGameOver?: boolean }) => { if (opts?.confirmedGameOver) locked = false; return { cleared: !locked, message: locked ? 'Lichess could not be asked.' : 'Analysis is unlocked because you confirmed the game is over.' }; });
  s.lichess.clearLiveGameLock = clear;
  renderUi(<SettingsScreen />, { services: s });
  expect(await screen.findByText(/has not been confirmed as finished/i)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /ask lichess if my game is over/i }));
  await waitFor(() => expect(clear).toHaveBeenCalledWith());
  expect(screen.getByText(/has not been confirmed as finished/i)).toBeTruthy(); // still locked: nothing was confirmed
  fireEvent.click(screen.getByRole('button', { name: /^my game is over$/i }));
  fireEvent.click(screen.getByRole('button', { name: /yes, my game is over/i }));
  await waitFor(() => expect(clear).toHaveBeenCalledWith({ confirmedGameOver: true }));
  await waitFor(() => expect(screen.queryByText(/has not been confirmed as finished/i)).toBeNull());
});
