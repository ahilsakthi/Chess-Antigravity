import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from '@testing-library/react';
import { App } from '../../src/App';
import { createDemoServices } from '../../src/ui/demoServices';
import { resetUiStores } from '../../src/ui/stores';

beforeEach(() => resetUiStores());

test('bottom navigation reaches every main screen', async () => {
  render(<App services={createDemoServices()} />);
  const nav = screen.getByRole('navigation', { name: 'Main' });
  for (const [label, heading] of [['Openings', 'Openings'], ['Middle', 'Middlegame'], ['Tactics', 'Tactics'], ['Endgames', 'Endgames'], ['War Room', 'War Room'], ['More', 'More'], ['Play', 'Play']] as const) {
    fireEvent.click(within(nav).getByRole('button', { name: new RegExp(label) }));
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeTruthy();
  }
});

test('starting a game hides the bottom navigation (player locked into the live game)', async () => {
  render(<App services={createDemoServices()} />);
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: /Play/ }));
  fireEvent.click(await screen.findByRole('button', { name: /start game/i }));
  await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull());
  expect(await screen.findByRole('button', { name: /resign/i })).toBeTruthy();
  expect(screen.getAllByText(/no take-backs/i).length).toBeGreaterThan(0);
});

test('an active game is restored on app start', async () => {
  const s = createDemoServices();
  await s.gameService.createGame({ mode: 'SPARRING', engineProfile: 'LADDER_MASTER', playerColor: 'WHITE', timeControl: { initialSec: 5400, incrementSec: 30, preset: '90+30' } });
  render(<App services={s} />);
  expect(await screen.findByRole('button', { name: /resign/i })).toBeTruthy();
  expect(screen.getByTestId('clock-white').textContent).toMatch(/^1:30:00|^1:29:5/);
});

test('Lichess features show the offline banner when offline', async () => {
  const s = createDemoServices({ online: () => false });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
  render(<App services={s} />);
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: /Openings/ }));
  fireEvent.click(await screen.findByRole('tab', { name: 'Novelty Lab' }));
  expect(screen.getByText(/needs internet/i)).toBeTruthy();
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
});
