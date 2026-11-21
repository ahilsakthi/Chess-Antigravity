import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { LiveGame } from '../../src/screens/Play/LiveGame';
import { createDemoServices } from '../../src/ui/demoServices';
import { resetUiStores, useNav } from '../../src/ui/stores';
import { FORBIDDEN_LIVE_CONTROL, liveGame, renderUi, setVisibility } from './helpers';

beforeEach(() => resetUiStores());
afterEach(async () => { await act(async () => setVisibility('visible')); });

function servicesWithGame(over = {}) {
  const s = createDemoServices();
  const g = liveGame(over);
  let state = g;
  s.gameService.pause = vi.fn(async () => { state = { ...state, clock: { ...state.clock, runningSince: null } }; return state; });
  s.gameService.resume = vi.fn(async () => { state = { ...state, clock: { ...state.clock, runningSince: new Date().toISOString() } }; return state; });
  s.gameService.getActiveGame = vi.fn(async () => state);
  return { s, g };
}

test('pause overlay appears when the app is backgrounded and tapping resumes (D-17)', async () => {
  const { s, g } = servicesWithGame();
  renderUi(<LiveGame initial={g} onExit={() => undefined} />, { services: s });
  expect(screen.queryByRole('button', { name: /paused — tap to resume/i })).toBeNull();
  await act(async () => setVisibility('hidden'));
  await waitFor(() => expect(s.gameService.pause).toHaveBeenCalledWith('g1', 'BACKGROUNDED'));
  await act(async () => setVisibility('visible'));
  const overlay = await screen.findByRole('button', { name: /paused — tap to resume/i });
  expect(screen.getByLabelText('Clocks frozen')).toBeTruthy();
  fireEvent.click(overlay);
  await waitFor(() => expect(s.gameService.resume).toHaveBeenCalledWith('g1'));
  await waitFor(() => expect(screen.queryByRole('button', { name: /paused — tap to resume/i })).toBeNull());
});

test('a game restored with frozen clocks (app restart) shows the pause overlay', () => {
  const { s, g } = servicesWithGame();
  renderUi(<LiveGame initial={{ ...g, clock: { ...g.clock, runningSince: null } }} onExit={() => undefined} />, { services: s });
  expect(screen.getByRole('button', { name: /paused — tap to resume/i })).toBeTruthy();
});

test('live game screen has no take-back / hint / eval controls and locks navigation', () => {
  const { s, g } = servicesWithGame({ claimable: [] });
  renderUi(<LiveGame initial={g} onExit={() => undefined} />, { services: s });
  for (const b of screen.queryAllByRole('button')) expect(`${b.textContent} ${b.getAttribute('aria-label') ?? ''}`).not.toMatch(FORBIDDEN_LIVE_CONTROL);
  expect(screen.queryByRole('button', { name: /claim draw/i })).toBeNull();
  expect(useNav.getState().locked).toBe(true);
});

test('draw claim shown when claimable and calls the service', async () => {
  const { s, g } = servicesWithGame({ claimable: ['FIFTY_MOVE'] });
  s.gameService.claimDraw = vi.fn(async () => ({ ...g, status: 'COMPLETED' as const, result: '1/2-1/2' as const, terminationReason: 'FIFTY_MOVE_CLAIM', claimable: [] }));
  renderUi(<LiveGame initial={g} onExit={() => undefined} />, { services: s });
  fireEvent.click(screen.getByRole('button', { name: /claim draw \(50-move rule\)/i }));
  await waitFor(() => expect(s.gameService.claimDraw).toHaveBeenCalledWith('g1', 'FIFTY_MOVE'));
  expect(await screen.findByRole('button', { name: /review this game/i })).toBeTruthy();
  expect(useNav.getState().locked).toBe(false);
});

test('engine fallback banner is shown when the WASM engine took over', () => {
  const { s, g } = servicesWithGame({ engineFallback: true });
  renderUi(<LiveGame initial={g} onExit={() => undefined} />, { services: s });
  expect(screen.getByText(/backup engine took over/i)).toBeTruthy();
});
