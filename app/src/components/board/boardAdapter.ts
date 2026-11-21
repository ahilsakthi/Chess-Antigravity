// Thin adapter over chessground so board mode logic can be tested independently of the rendering library.
// The default factory uses the real chessground (it also runs in happy-dom); tests may inject a recorder.
import { createContext } from 'react';
import { Chessground } from '@lichess-org/chessground';
import type { Config } from '@lichess-org/chessground/config';

export type BoardConfig = Config;
export interface BoardAdapter { set(config: BoardConfig): void; destroy(): void; }
export type BoardAdapterFactory = (el: HTMLElement, config: BoardConfig) => BoardAdapter;

export const chessgroundAdapter: BoardAdapterFactory = (el, config) => {
  const api = Chessground(el, config);
  return { set: (c) => api.set(c), destroy: () => api.destroy() };
};

export const BoardAdapterContext = createContext<BoardAdapterFactory>(chessgroundAdapter);
