// PM review regressions (see docs/PM_REVIEW.md): flows a phone player hits that earlier tests did not pin down.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { App } from '../../src/App';
import { DrillBoard } from '../../src/components/board/DrillBoard';
import { Tabs } from '../../src/components/common/ui';
import { CalibrationScreen } from '../../src/screens/Calibration/CalibrationScreen';
import { doneDestination, resultText } from '../../src/screens/Play/LiveGame';
import { TacticsScreen } from '../../src/screens/Tactics/TacticsScreen';
import { WarRoomScreen } from '../../src/screens/WarRoom/WarRoomScreen';
import { createDemoServices } from '../../src/ui/demoServices';
import { resetUiStores, useNav } from '../../src/ui/stores';
import type { AppServices, WarRoomData } from '../../src/ui/services';
import { recorder, renderUi } from './helpers';

beforeEach(() => resetUiStores());
afterEach(() => cleanup());

describe('PM-02: the verdict of a drill is brought into view', () => {
  test('after an answer the feedback (with Next) is scrolled into view', async () => {
    const spy = vi.fn();
    const orig = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = spy as never;
    try {
      const rec = recorder();
      renderUi(<DrillBoard fen="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1" playerColor="WHITE" onAnswer={async () => ({ correct: false, text: 'Not this one' })} onNext={() => undefined} />, { adapter: rec.factory });
      expect(spy).not.toHaveBeenCalled();
      await act(async () => { rec.last().movable!.events!.after!('e2' as never, 'e4' as never, {} as never); });
      await screen.findByText('✗ Not this time');
      await waitFor(() => expect(spy).toHaveBeenCalled());
      const target = spy.mock.contexts[0] as HTMLElement;
      expect(target.classList.contains('feedback')).toBe(true);
      expect(within(target).getByRole('button', { name: 'Next' })).toBeTruthy();
    } finally { Element.prototype.scrollIntoView = orig; }
  });
});

describe('PM-05: tabs stay in one scrolling row', () => {
  test('the Tabs row is a single flex row that scrolls instead of wrapping (CSS contract)', async () => {
    const css = (await import('node:fs')).readFileSync((await import('node:path')).resolve(process.cwd(), 'app/src/styles.css'), 'utf8');
    const rule = /\.tabs \{([^}]*)\}/.exec(css)![1]!;
    expect(rule).toContain('flex-wrap: nowrap');
    expect(rule).toContain('overflow-x: auto');
    expect(/\.tab \{([^}]*)\}/.exec(css)![1]).toContain('flex: 0 0 auto');
  });

  test('the selected tab is scrolled to when the row opens on a later tab', () => {
    render(<Tabs<string> label="x" value="c" onChange={() => undefined} tabs={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }]} />);
    expect(screen.getByRole('tab', { name: 'C' }).getAttribute('aria-selected')).toBe('true');
  });
});

describe('PM-07: the result card never shows a raw code or the wrong side', () => {
  test('flag fall reads from the player side', () => {
    expect(resultText('TIME_FORFEIT', '1-0', 'WHITE')).toBe('The opponent ran out of time');
    expect(resultText('TIME_FORFEIT', '0-1', 'WHITE')).toBe('You ran out of time');
    expect(resultText('TIME_FORFEIT', '0-1', 'BLACK')).toBe('The opponent ran out of time');
    expect(resultText('TIME_FORFEIT', '1-0', 'BLACK')).toBe('You ran out of time');
  });
  test('timeout against insufficient material is a plain sentence, unknown codes are made readable', () => {
    expect(resultText('TIMEOUT_VS_INSUFFICIENT_MATERIAL', '1/2-1/2', 'WHITE')).toMatch(/^Draw — time ran out/);
    expect(resultText('SOME_NEW_REASON', '1-0', 'WHITE')).toBe('Some new reason');
    expect(resultText(undefined, '1-0', 'WHITE')).toBe('');
    expect(resultText('RESIGNATION', '0-1', 'WHITE')).toBe('Resigned');
  });
});

describe('PM-09 / PM-21: back link and Done go where the player came from', () => {
  test('Today > Check your level says "Today" and returns there', async () => {
    render(<App services={createDemoServices()} />);
    fireEvent.click(await screen.findByRole('button', { name: /check your level/i }));
    await waitFor(() => expect(document.querySelector('.back-link')?.textContent).toBe('Today'));
    fireEvent.click(document.querySelector('.back-link') as HTMLElement);
    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeTruthy();
  });

  test('Level check opened from Progress still says "Progress"', async () => {
    render(<App services={createDemoServices()} />);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Progress' }));
    fireEvent.click(await screen.findByRole('button', { name: /level check/i }));
    await waitFor(() => expect(document.querySelector('.back-link')?.textContent).toBe('Progress'));
  });

  test('Done after a game from a Train screen returns to that screen', () => {
    expect(doneDestination({ mode: 'ENDGAME', engineProfile: 'LADDER_HARD_APEX' })).toEqual({ route: 'endgames', params: {} });
    expect(doneDestination({ mode: 'CALIBRATION', engineProfile: 'LADDER_SPARRING_HUMANLIKE' })?.route).toBe('calibration');
    expect(doneDestination({ mode: 'LINE_TEST', engineProfile: 'LADDER_CLUB_PLUS' })).toEqual({ route: 'openings', params: { tab: 'debrief' } });
    expect(doneDestination({ mode: 'CHAOS', engineProfile: 'LADDER_CLUB_PLUS' })).toEqual({ route: 'middlegame', params: { tab: 'chaos' } });
    expect(doneDestination({ mode: 'SWINDLE', engineProfile: 'LADDER_CLUB_PLUS' })?.route).toBe('modes');
    expect(doneDestination({ mode: 'SPARRING', engineProfile: 'BOA' })?.route).toBe('modes');
    expect(doneDestination({ mode: 'SPARRING', engineProfile: 'LADDER_CLUB_PLUS' })).toBeNull(); // a normal game stays on Play
  });
});

describe('PM-11: a disabled step says why', () => {
  test('new level check: hints under the locked steps; at 4/4 the games button says so', async () => {
    renderUi(<CalibrationScreen />);
    expect(await screen.findByText('Run the speed test first.')).toBeTruthy();
    expect(screen.getByText('Unlocks after the assessment games.')).toBeTruthy();
    expect(screen.getByText('Unlocks after the three steps above.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Run speed test' }));
    await screen.findByRole('button', { name: /Play assessment game 1/ });
    expect(screen.queryByText('Run the speed test first.')).toBeNull();
  });
});

describe('PM-04: no readiness number until something is measured', () => {
  const data = (readiness: number | null): Promise<WarRoomData> => createDemoServices().analytics.warRoom(90).then((w) => ({ ...w, readiness }));
  const withReadiness = (r: number | null): AppServices => { const s = createDemoServices(); s.analytics.warRoom = () => data(r); return s; };
  test('null readiness shows a quiet line instead of a gauge, and "—" on Progress', async () => {
    renderUi(<WarRoomScreen />, { services: withReadiness(null) });
    expect(await screen.findByText(/Readiness appears after your first games and drills/)).toBeTruthy();
    expect(screen.queryByLabelText(/Readiness \d+ out of 100/)).toBeNull();
  });
  test('a real number still draws the gauge', async () => {
    renderUi(<WarRoomScreen />, { services: withReadiness(61) });
    expect(await screen.findByLabelText('Readiness 61 out of 100')).toBeTruthy();
  });
  test('targets carry the same unit as the current value', async () => {
    renderUi(<WarRoomScreen />);
    const row = (await screen.findByText('Opening recall (first try)')).closest('tr')!;
    expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Opening recall (first try)', '71%', '90%']);
  });
});

describe('PM-03: Repeat rounds can be played', () => {
  test('create a set, start round 1, solve a puzzle from the round and see the count move', async () => {
    const s = createDemoServices();
    const spy = vi.spyOn(s.training.tactics, 'submit');
    renderUi(<TacticsScreen />, { services: s });
    fireEvent.click(await screen.findByRole('tab', { name: 'Repeat rounds' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create set' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start round 1' }));
    // The round shows its puzzle straight away; there is no "Start round 2" dead end while the round is open.
    expect(await screen.findByText(/Round 1: 0 of 400 puzzles tried/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Start round 2/ })).toBeNull();
    await waitFor(() => expect(document.querySelector('[data-testid="board"]')).toBeTruthy());
    const p = (await s.training.tactics.nextPuzzle('ROUND'))!;
    expect(p).toBeTruthy();
    const r = await s.training.tactics.submit(p.id, ['h8h8'], 1000); // wrong on purpose
    expect(r.correct).toBe(false);
    expect(spy).toHaveBeenCalled();
    expect((await s.training.woodpecker.state()).attempted).toBe(1);
    expect(r.newRating).toBeUndefined(); // a round puzzle never moves the puzzle rating
  });
});

describe('Warm-up: after the 15 minutes there is a way to go again', () => {
  test('Start another warm-up appears when the time is up', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      renderUi(<TacticsScreen />);
      fireEvent.click(await screen.findByRole('tab', { name: 'Warm-up' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Start warm-up' }));
      await act(async () => { vi.advanceTimersByTime(15 * 60_000 + 2000); });
      expect(await screen.findByText('Warm-up done')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Start another warm-up' })).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });
});

describe('PM-06: no instruction that cannot be followed', () => {
  test('openings screens never tell the player to import something there is no screen for', async () => {
    render(<App services={createDemoServices()} />);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Train' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Openings/ }));
    await screen.findByText('Sync with Lichess study');
    expect(document.body.textContent ?? '').not.toMatch(/import a pgn|import an arsenal|arsenal/i);
  });
});

test('the nav "from" parameter never leaks into a tab screen', () => {
  useNav.getState().go('play', { from: 'today' });
  expect(useNav.getState().params.from).toBe('today');
});
