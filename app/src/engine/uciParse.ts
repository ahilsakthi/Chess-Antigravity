import type { PvLine } from '../shared/types';

/** Parses a UCI "info ... pv ..." line into a PvLine (null if not a PV line). */
export function parseInfoLine(line: string): PvLine | null {
  if (!line.startsWith('info') || !line.includes(' pv ')) return null;
  const t = line.split(/\s+/);
  const num = (k: string) => { const i = t.indexOf(k); return i >= 0 ? Number(t[i + 1]) : undefined; };
  const depth = num('depth') ?? 0;
  const multipv = num('multipv') ?? 1;
  let cp: number | null = null, mate: number | null = null;
  const si = t.indexOf('score');
  if (si >= 0) {
    if (t[si + 1] === 'cp') cp = Number(t[si + 2]);
    else if (t[si + 1] === 'mate') mate = Number(t[si + 2]);
  }
  if (t.includes('lowerbound') || t.includes('upperbound')) return null;
  const pi = t.indexOf('pv');
  return { moves: t.slice(pi + 1), cp, mate, depth, multipv };
}

/** Extracts `nodes N` from any UCI info line (null if absent). */
export function parseNodes(line: string): number | null {
  if (!line.startsWith('info')) return null;
  const m = / nodes (\d+)/.exec(line);
  return m ? Number(m[1]) : null;
}

/** Parses "bestmove e2e4 [ponder ...]" → "e2e4"; "(none)"/"0000" → null; non-bestmove → undefined. */
export function parseBestMove(line: string): string | null | undefined {
  if (!line.startsWith('bestmove')) return undefined;
  const mv = line.split(/\s+/)[1];
  return !mv || mv === '(none)' || mv === '0000' ? null : mv;
}
