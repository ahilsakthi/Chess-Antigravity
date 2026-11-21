import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { BoardAdapterContext, type BoardAdapterFactory, type BoardConfig } from '../../src/components/board/boardAdapter';
import { ServicesProvider } from '../../src/ui/ServicesContext';
import { createDemoServices } from '../../src/ui/demoServices';
import type { AppServices, LiveGameView } from '../../src/ui/services';
import { START_FEN } from '../../src/ui/chess';

/** Records every config pushed to the board so mode logic can be asserted without inspecting chessground internals. */
export function recorder() {
  const configs: BoardConfig[] = [];
  const factory: BoardAdapterFactory = (_el, c) => { configs.push(c); return { set: (x) => { configs.push(x); }, destroy: () => undefined }; };
  return { factory, configs, last: () => configs[configs.length - 1]! };
}

export function renderUi(ui: ReactElement, opts: { services?: AppServices; adapter?: BoardAdapterFactory } = {}) {
  const services = opts.services ?? createDemoServices();
  const wrap = (el: ReactElement) => {
    const inner = <ServicesProvider services={services}>{el}</ServicesProvider>;
    return opts.adapter ? <BoardAdapterContext.Provider value={opts.adapter}>{inner}</BoardAdapterContext.Provider> : inner;
  };
  const r = render(wrap(ui));
  return { ...r, rerender: (el: ReactElement) => r.rerender(wrap(el)), services };
}

export function liveGame(over: Partial<LiveGameView> = {}): LiveGameView {
  return {
    id: 'g1', mode: 'SPARRING', engineProfile: 'LADDER_CLUB_PLUS', engineImpl: 'STOCKFISH_NATIVE', playerColor: 'WHITE',
    startingFen: START_FEN, fen: START_FEN, moves: [], clock: { whiteMs: 900_000, blackMs: 900_000, incrementMs: 10_000, runningSince: new Date().toISOString() },
    timeControl: { initialSec: 900, incrementSec: 10, preset: '15+10' }, status: 'ACTIVE', result: '*', claimable: [], automaticEnd: null,
    touchMoveStrict: false, engineFallback: false, opponentName: 'Club+', ...over,
  };
}

/** Buttons that must never exist on a live board (Invariant 2, FR-RULE-01/04). */
export const FORBIDDEN_LIVE_CONTROL = /undo|take\s*-?back|hint|eval|engine line|analy[sz]e|best move|previous move|first move/i;

export function setVisibility(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}
