// Opening Warfare Lab extras: blitz Line-Test presets built from the repertoire (FR-OPEN-06) and the Human-Killer
// Novelty Lab (FR-OPEN-08).
//
// Line-Test: every root-to-leaf path of an active arsenal is a line. A LINE_TEST game starts from the line's first
// position; while the game follows the line the engine replies with the line's own moves (book), so the player is tested
// on the whole line at speed. After the game the first deviation (who left the line, the book move, its briefing idea)
// is reported.
//
// Novelty Lab (PROPOSED parameters, all configurable): breadth-first over the ECO subtree up to game ply 14 using the
// authenticated Lichess Opening Explorer (BACKGROUND queue priority, cached) in the rating band player .. player+400; a
// player move qualifies when it scores > 60% for the mover over >= 20 games and the on-device engine rates the resulting
// position no worse than −0.20 for the mover ("sound within ±0.20"). Opponent nodes expand their 3 most played replies,
// player nodes their qualifying / most played moves; at most 40 Explorer lookups per scan. Online only.
import type { Db } from '../shared/platform';
import type { AnalysisProvider, ExplorerPort } from '../shared/ports';
import type { Color, SearchLimits } from '../shared/types';
import { lineCp } from './complexityIndex';
import { positionFromFen, uciToMove } from './featureExtractor';
import { makeFen } from 'chessops/fen';
import { parseSan, makeSan } from 'chessops/san';
import { makeUci } from 'chessops/util';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const normFen = (fen: string) => fen.trim().split(/\s+/).slice(0, 4).join(' ');
const sideOf = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'BLACK' : 'WHITE');
const plyOf = (fen: string) => ((Number(fen.split(' ')[5] ?? '1') || 1) - 1) * 2 + (sideOf(fen) === 'BLACK' ? 1 : 0);

interface NodeRow { id: string; repertoire_id: string; parent_id: string | null; fen_before: string; fen_after: string; uci: string; san: string; ply: number; is_player_move: number; concept_briefing: string; srs_next_review_at: string }

async function pathTo(db: Db, leafId: string): Promise<NodeRow[]> {
  const path: NodeRow[] = [];
  let cur = await db.get<NodeRow>('SELECT * FROM repertoire_nodes WHERE id = ?', [leafId]);
  while (cur) {
    path.unshift(cur);
    cur = cur.parent_id ? await db.get<NodeRow>('SELECT * FROM repertoire_nodes WHERE id = ?', [cur.parent_id]) : undefined;
  }
  return path;
}

export function formatSanLine(startFen: string, sans: string[], max = 10): string {
  let ply = plyOf(startFen);
  const out: string[] = [];
  for (const s of sans.slice(0, max)) {
    if (ply % 2 === 0) out.push(`${ply / 2 + 1}.${s}`);
    else out.push(out.length === 0 ? `${(ply + 1) / 2}...${s}` : s);
    ply++;
  }
  return out.join(' ') + (sans.length > max ? ' …' : '');
}

export interface LineTestOption { lineId: string; name: string; startingFen: string; playerColor: Color; plies: number; repertoireId: string }

/** FR-OPEN-06: repertoire lines (root → leaf), due / least-reviewed lines first. */
export async function lineTestOptions(db: Db, limit = 30): Promise<LineTestOption[]> {
  const reps = await db.all<{ id: string; name: string; color: Color }>('SELECT id, name, color FROM repertoires WHERE is_active = 1 ORDER BY created_at, rowid');
  const out: Array<LineTestOption & { due: string }> = [];
  for (const r of reps) {
    const leaves = await db.all<{ id: string }>(
      'SELECT n.id FROM repertoire_nodes n WHERE n.repertoire_id = ? AND NOT EXISTS (SELECT 1 FROM repertoire_nodes c WHERE c.parent_id = n.id) ORDER BY n.rowid', [r.id]);
    for (const l of leaves) {
      const path = await pathTo(db, l.id);
      if (!path.length) continue;
      const due = path.filter((n) => n.is_player_move).map((n) => n.srs_next_review_at).sort()[0] ?? '9999';
      out.push({ lineId: l.id, repertoireId: r.id, name: `${r.name}: ${formatSanLine(path[0]!.fen_before, path.map((n) => n.san))}`, startingFen: path[0]!.fen_before, playerColor: r.color, plies: path.length, due });
    }
  }
  return out.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)).slice(0, limit).map(({ due: _d, ...o }) => o);
}

export const LINE_TEST_EVENT = 'LINE_TEST_STARTED';

export async function recordLineTest(db: Db, id: string, gameId: string, lineId: string, nowIso: string): Promise<void> {
  await db.run('INSERT INTO audit_log (id, event, detail, created_at) VALUES (?, ?, ?, ?)', [id, LINE_TEST_EVENT, JSON.stringify({ gameId, lineId }), nowIso]);
}

export async function lineTestFor(db: Db, gameId: string): Promise<string | null> {
  const rows = await db.all<{ detail: string }>('SELECT detail FROM audit_log WHERE event = ? ORDER BY created_at DESC, rowid DESC', [LINE_TEST_EVENT]);
  for (const r of rows) {
    try { const d = JSON.parse(r.detail) as { gameId?: string; lineId?: string }; if (d.gameId === gameId && d.lineId) return d.lineId; } catch { /* skip */ }
  }
  return null;
}

/**
 * Book move for the engine in a LINE_TEST game: while every position so far matches the line, return the line's next
 * move (only when it is the engine's turn). `history` = all FENs of the game, starting position first.
 */
export async function lineTestBookMove(db: Db, lineId: string, history: readonly string[], engineColor: Color): Promise<string | null> {
  const path = await pathTo(db, lineId);
  if (!path.length) return null;
  const lineFens = [path[0]!.fen_before, ...path.map((n) => n.fen_after)].map(normFen);
  const h = history.length;
  if (h > path.length) return null;
  for (let i = 0; i < h; i++) if (normFen(history[i]!) !== lineFens[i]) return null;
  const next = path[h - 1];
  if (!next || sideOf(next.fen_before) !== engineColor) return null;
  return next.uci;
}

export interface LineTestReport {
  gameId: string; lineId: string; exitPly: number | null; deviatedBy: 'PLAYER' | 'OPPONENT' | 'NONE'; playedSan?: string; bookSan?: string; idea?: string;
  completedLine: boolean;
}

/** First deviation of a LINE_TEST game from its line (FR-OPEN-06). */
export async function lineTestReport(db: Db, gameId: string, lineId: string): Promise<LineTestReport> {
  const g = await db.get<{ player_color: Color }>('SELECT player_color FROM games WHERE id = ?', [gameId]);
  if (!g) throw new Error('Unknown game');
  const path = await pathTo(db, lineId);
  const moves = await db.all<{ ply: number; uci: string; san: string; side: Color }>('SELECT ply, uci, san, side FROM game_moves WHERE game_id = ? ORDER BY ply', [gameId]);
  for (let i = 0; i < path.length; i++) {
    const m = moves[i];
    if (!m) return { gameId, lineId, exitPly: null, deviatedBy: 'NONE', completedLine: false };
    if (m.uci !== path[i]!.uci) {
      let idea: string | undefined;
      try { const b = JSON.parse(path[i]!.concept_briefing) as { summary?: string }; idea = b.summary || undefined; } catch { idea = undefined; }
      return { gameId, lineId, exitPly: m.ply, deviatedBy: m.side === g.player_color ? 'PLAYER' : 'OPPONENT', playedSan: m.san, bookSan: path[i]!.san, ...(idea ? { idea } : {}), completedLine: false };
    }
  }
  return { gameId, lineId, exitPly: null, deviatedBy: 'NONE', completedLine: true };
}

// ------------------------------------------------------------------------------------------------ Novelty Lab
/** ECO family roots (main line that opens each ECO range; verified legal by the resolver). */
const ECO_ROOTS: Array<{ from: string; to: string; san: string }> = [
  { from: 'A04', to: 'A09', san: 'Nf3' }, { from: 'A10', to: 'A39', san: 'c4' }, { from: 'A40', to: 'A44', san: 'd4' },
  { from: 'A45', to: 'A49', san: 'd4 Nf6' }, { from: 'A50', to: 'A79', san: 'd4 Nf6 c4' }, { from: 'A80', to: 'A99', san: 'd4 f5' },
  { from: 'B00', to: 'B00', san: 'e4' }, { from: 'B01', to: 'B01', san: 'e4 d5' }, { from: 'B02', to: 'B05', san: 'e4 Nf6' },
  { from: 'B06', to: 'B06', san: 'e4 g6' }, { from: 'B07', to: 'B09', san: 'e4 d6 d4 Nf6' }, { from: 'B10', to: 'B19', san: 'e4 c6' },
  { from: 'B20', to: 'B99', san: 'e4 c5' }, { from: 'C00', to: 'C19', san: 'e4 e6' }, { from: 'C20', to: 'C29', san: 'e4 e5' },
  { from: 'C30', to: 'C39', san: 'e4 e5 f4' }, { from: 'C40', to: 'C41', san: 'e4 e5 Nf3' }, { from: 'C42', to: 'C43', san: 'e4 e5 Nf3 Nf6' },
  { from: 'C44', to: 'C49', san: 'e4 e5 Nf3 Nc6' }, { from: 'C50', to: 'C59', san: 'e4 e5 Nf3 Nc6 Bc4' }, { from: 'C60', to: 'C99', san: 'e4 e5 Nf3 Nc6 Bb5' },
  { from: 'D00', to: 'D05', san: 'd4 d5' }, { from: 'D06', to: 'D69', san: 'd4 d5 c4' }, { from: 'D70', to: 'D99', san: 'd4 Nf6 c4 g6 Nc3 d5' },
  { from: 'E00', to: 'E09', san: 'd4 Nf6 c4 e6' }, { from: 'E10', to: 'E19', san: 'd4 Nf6 c4 e6 Nf3' }, { from: 'E20', to: 'E59', san: 'd4 Nf6 c4 e6 Nc3 Bb4' },
  { from: 'E60', to: 'E99', san: 'd4 Nf6 c4 g6' },
];

export class NoveltyInputError extends Error {}

export function playSanLine(sans: string[], startFen = START_FEN): { fen: string; uci: string[]; san: string[] } {
  const pos = positionFromFen(startFen);
  const uci: string[] = []; const san: string[] = [];
  for (const raw of sans) {
    const tok = raw.replace(/^\d+\.(\.\.)?/, '').trim();
    if (!tok) continue;
    const mv = parseSan(pos, tok);
    if (!mv) throw new NoveltyInputError(`"${tok}" is not a legal move here`);
    san.push(makeSan(pos, mv)); uci.push(makeUci(mv)); pos.play(mv);
  }
  return { fen: makeFen(pos.toSetup()), uci, san };
}

/** ECO code, FEN or SAN move list → root position. */
export function resolveEcoRoot(input: string): { fen: string; sanLine: string[]; label: string } {
  const t = input.trim();
  if (!t) throw new NoveltyInputError('Enter an ECO code (e.g. C50) or the moves (e.g. 1.e4 e5 2.Nf3)');
  if (t.includes('/')) { positionFromFen(t); return { fen: t, sanLine: [], label: 'custom position' }; }
  if (/^[A-E]\d\d$/i.test(t)) {
    const code = t.toUpperCase();
    const root = ECO_ROOTS.find((r) => code >= r.from && code <= r.to && r.from[0] === code[0]);
    if (!root) throw new NoveltyInputError(`No family root is known for ${code}; enter the moves instead (e.g. 1.e4 e5 2.Nf3)`);
    const p = playSanLine(root.san.split(' '));
    return { fen: p.fen, sanLine: p.san, label: code };
  }
  const p = playSanLine(t.replace(/\d+\.(\.\.)?/g, ' ').split(/\s+/).filter(Boolean));
  return { fen: p.fen, sanLine: p.san, label: p.san.join(' ') };
}

export const LICHESS_RATING_BUCKETS = [0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500] as const;

/** Explorer rating buckets overlapping [rating, rating + up]. */
export function ratingBand(rating: number, up = 400): number[] {
  const out: number[] = [];
  LICHESS_RATING_BUCKETS.forEach((b, i) => {
    const next = LICHESS_RATING_BUCKETS[i + 1] ?? 4000;
    if (b < rating + up && next > rating) out.push(b);
  });
  return out;
}

export interface NoveltyOptions {
  explorer: ExplorerPort; analysis: AnalysisProvider | null; playerRating: number; playerColor?: Color | null;
  bandUp?: number; maxPly?: number; soundCp?: number; minScorePct?: number; minGames?: number; maxLookups?: number; limits?: SearchLimits;
  onProgress?(p: { lookups: number; found: number }): void;
}
export interface NoveltyResult { sanLine: string[]; uciLine: string[]; evalCp: number; scorePct: number; games: number; playerColor: Color }
export interface NoveltyScanReport { root: { fen: string; sanLine: string[]; label: string }; lines: NoveltyResult[]; lookups: number; complete: boolean; ratings: number[] }

export async function noveltyScan(rootInput: string, o: NoveltyOptions): Promise<NoveltyScanReport> {
  const root = resolveEcoRoot(rootInput);
  const ratings = ratingBand(o.playerRating, o.bandUp ?? 400);
  const maxPly = Math.max(o.maxPly ?? 14, plyOf(root.fen) + 2);
  const soundCp = o.soundCp ?? 20;
  const minScore = o.minScorePct ?? 60;
  const minGames = o.minGames ?? 20;
  const maxLookups = o.maxLookups ?? 40;
  const limits = o.limits ?? { depth: 14 };
  const lines: NoveltyResult[] = [];
  const queue: Array<{ fen: string; san: string[]; uci: string[] }> = [{ fen: root.fen, san: [...root.sanLine], uci: [] }];
  const seen = new Set<string>();
  let lookups = 0;
  let complete = true;
  while (queue.length) {
    if (lookups >= maxLookups) { complete = false; break; }
    const node = queue.shift()!;
    const key = normFen(node.fen);
    if (seen.has(key) || plyOf(node.fen) >= maxPly) continue;
    seen.add(key);
    const res = await o.explorer.lookup('lichess', node.fen, { ratings, speeds: ['rapid', 'classical'] });
    lookups++;
    o.onProgress?.({ lookups, found: lines.length });
    if (!res) { complete = false; break; } // offline / signed out / rate-limited with no cache: stop cleanly
    const mover = sideOf(node.fen);
    const forPlayer = !o.playerColor || o.playerColor === mover;
    const moves = res.moves.map((m) => {
      const games = m.white + m.draws + m.black;
      const pts = mover === 'WHITE' ? m.white + m.draws / 2 : m.black + m.draws / 2;
      return { ...m, games, scorePct: games ? (100 * pts) / games : 0 };
    }).filter((m) => m.games >= minGames).sort((a, b) => b.games - a.games);
    const expand: typeof moves = [];
    for (const m of moves) {
      const pos = positionFromFen(node.fen);
      const mv = uciToMove(pos, m.uci);
      if (!mv || !pos.isLegal(mv)) continue;
      const san = makeSan(pos, mv);
      pos.play(mv);
      const fenAfter = makeFen(pos.toSetup());
      if (forPlayer && m.scorePct > minScore && o.analysis) {
        const a = await o.analysis.analyse(fenAfter, { ...limits, multiPv: 1 });
        const l = a.lines[0];
        if (l) {
          const moverCp = -lineCp(l);
          if (moverCp >= -soundCp) lines.push({ sanLine: [...node.san, san], uciLine: [...node.uci, m.uci], evalCp: moverCp, scorePct: Math.round(m.scorePct), games: m.games, playerColor: mover });
        }
      }
      if (expand.length < 3) {
        expand.push({ ...m, san });
        queue.push({ fen: fenAfter, san: [...node.san, san], uci: [...node.uci, m.uci] });
      } else if (!forPlayer) break;
    }
  }
  lines.sort((a, b) => b.scorePct - a.scorePct || b.games - a.games);
  return { root, lines, lookups, complete, ratings };
}

/** Side the player keeps a repertoire for at this position (null = none / both). */
export async function repertoireColorAt(db: Db, fen: string): Promise<Color | null> {
  const rows = await db.all<{ color: Color; fen_before: string; fen_after: string }>(
    'SELECT r.color, n.fen_before, n.fen_after FROM repertoire_nodes n JOIN repertoires r ON r.id = n.repertoire_id WHERE r.is_active = 1');
  const k = normFen(fen);
  const colors = new Set(rows.filter((r) => normFen(r.fen_before) === k || normFen(r.fen_after) === k).map((r) => r.color));
  return colors.size === 1 ? [...colors][0]! : null;
}
