import { useContext, useEffect, useMemo, useRef } from 'react';
import type { Key } from '@lichess-org/chessground/types';
import type { BoardArrow, Color } from '../../shared/types';
import { isCheck, toCg, turnOf } from '../../ui/chess';
import { BoardAdapterContext, type BoardAdapter, type BoardConfig } from './boardAdapter';

export interface BoardSurfaceProps {
  fen: string;
  orientation: Color;
  /** Side allowed to move pieces, or null for a view-only board. */
  movableColor: Color | null;
  dests: Map<string, string[]>;
  draggable: boolean;
  showDests: boolean;
  lastMove?: [string, string];
  arrows?: BoardArrow[];
  hidePieces?: boolean;
  onMove?(orig: string, dest: string): void;
  onSelect?(key: string): void;
  /** Bump to force the board back to `fen` (e.g. after a rejected move). */
  resyncKey?: number;
  label?: string;
}

export function BoardSurface(p: BoardSurfaceProps) {
  const el = useRef<HTMLDivElement>(null);
  const adapter = useRef<BoardAdapter | null>(null);
  const factory = useContext(BoardAdapterContext);
  const onMove = useRef(p.onMove);
  const onSelect = useRef(p.onSelect);
  onMove.current = p.onMove;
  onSelect.current = p.onSelect;

  const arrowsKey = JSON.stringify(p.arrows ?? []);
  const config = useMemo<BoardConfig>(() => ({
    fen: p.fen,
    orientation: toCg(p.orientation),
    turnColor: toCg(turnOf(p.fen)),
    check: isCheck(p.fen),
    lastMove: p.lastMove as Key[] | undefined,
    coordinates: true,
    viewOnly: false,
    disableContextMenu: true,
    autoCastle: true,
    highlight: { lastMove: true, check: true },
    animation: { enabled: true, duration: 150 },
    movable: {
      free: false,
      color: p.movableColor ? toCg(p.movableColor) : undefined,
      dests: (p.movableColor ? p.dests : new Map()) as Map<Key, Key[]>,
      showDests: p.showDests,
      events: { after: (orig, dest) => onMove.current?.(orig, dest) },
    },
    premovable: { enabled: false },
    predroppable: { enabled: false },
    draggable: { enabled: p.draggable, showGhost: true },
    selectable: { enabled: true },
    events: { select: (key) => onSelect.current?.(key) },
    drawable: {
      enabled: false, visible: true,
      autoShapes: (p.arrows ?? []).map((a) => ({ orig: a.orig as Key, dest: a.dest as Key, brush: a.brush })),
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [p.fen, p.orientation, p.movableColor, p.dests, p.draggable, p.showDests, p.lastMove?.[0], p.lastMove?.[1], arrowsKey, p.resyncKey]);

  useEffect(() => {
    if (!el.current) return;
    adapter.current = factory(el.current, config);
    return () => { adapter.current?.destroy(); adapter.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factory]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    adapter.current?.set(config);
  }, [config]);

  return (
    <div className={`board-frame${p.hidePieces ? ' pieces-hidden' : ''}`} data-pieces-hidden={p.hidePieces ? 'true' : 'false'}
      data-draggable={p.draggable ? 'true' : 'false'} aria-label={p.label ?? 'Chess board'} role="img">
      <div ref={el} className="board cg-board-host" data-testid="board" />
    </div>
  );
}
