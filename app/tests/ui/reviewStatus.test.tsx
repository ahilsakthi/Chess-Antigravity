import { fireEvent, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { ReviewScreen } from '../../src/screens/Review/ReviewScreen';
import { createDemoServices } from '../../src/ui/demoServices';
import { resetUiStores, useNav } from '../../src/ui/stores';
import { renderUi } from './helpers';

beforeEach(() => resetUiStores());

test('a game whose review died says so in its row, and the row carries the retry', async () => {
  const s = createDemoServices({ failedAnalysis: ['sample-1'] });
  const spy = vi.spyOn(s.gameService, 'retryAnalysis');
  useNav.setState({ route: 'review', params: {} });
  renderUi(<ReviewScreen />, { services: s });
  expect(await screen.findByText(/review didn't finish/)).toBeTruthy();
  // the old bug: FAILED read as "analysing…" forever
  expect(screen.queryByText(/analysing…/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /try the review again/i }));
  await waitFor(() => expect(spy).toHaveBeenCalledWith('sample-1'));
  await waitFor(() => expect(screen.queryByText(/review didn't finish/)).toBeNull());
});

test('a finished review says nothing and offers no retry', async () => {
  const s = createDemoServices();
  useNav.setState({ route: 'review', params: {} });
  renderUi(<ReviewScreen />, { services: s });
  expect(await screen.findByText(/Italian Game/)).toBeTruthy();
  expect(screen.queryByText(/review didn't finish|analysing…/)).toBeNull();
  expect(screen.queryByRole('button', { name: /try the review again/i })).toBeNull();
});
