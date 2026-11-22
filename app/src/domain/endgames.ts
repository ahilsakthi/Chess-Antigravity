// Endgame suite (FR-END-01..05): curriculum from seeded (build-verified) lessons, Syzygy Torture feedback, decomposition
// drills from the player's own endgames, and practical-sparring metrics.
//
// Honesty rules (FR-END-01): a curriculum position is labelled TABLEBASE only when tablebase_verified holds a real Syzygy
// result for it (shipped from a build-time MATCH, or cached from a live Lichess probe) that agrees with the lesson's goal.
// Everything else is labelled ENGINE ("engine/literature-verified") — never claimed exact.
// Syzygy Torture (FR-END-02): online, every position is probed live via the TablebasePort; offline, only positions that
// already have a tablebase_verified row can be used (TablebasePort answers from that table without network).
import { Chess, SquareSet } from 'chessops';
import { makeFen, parseFen } from 'chessops/fen';
import type { Db } from '../shared/platform';
import type { TablebasePort, TablebaseResult } from '../shared/ports';
import type { Color } from '../shared/types';
import { detectPhase } from './featureExtractor';

export type EndgameGoal = 'WIN' | 'DRAW';
export type EndgameVerification = 'TABLEBASE' | 'ENGINE';
export const VERIFICATION_LABEL: Record<EndgameVerification, string> = { TABLEBASE: 'Tablebase-verified (exact)', ENGINE: 'Engine/literature-verified' };
export const MAX_TB_PIECES = 7;

export interface CurriculumPosition {
  id: string; itemId: string; positionId: string; title: string; fen: string; playerColor: Color; goal: EndgameGoal;
  verification: EndgameVerification; verificationLabel: string; pieces: number; level: string; theme: string; order: number;
  explanation: string; bestSan: string | null; solutionSan: string[];
}

const normFen = (fen: string) => fen.trim().split(/\s+/).slice(0, 4).join(' ');
export const pieceCount = (fen: string) => (fen.split(' ')[0] ?? '').replace(/[^a-zA-Z]/g, '').length;
const sideOf = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'BLACK' : 'WHITE');

/** Does a tablebase WDL (side to move) satisfy the lesson goal for the side to move? */
export function wdlMatchesGoal(wdl: number, goal: EndgameGoal): boolean {
  return goal === 'WIN' ? wdl === 2 : wdl > -2 && wdl < 2;
}

async function tbRow(db: Db, fen: string): Promise<{ wdl: number; dtz: number | null; best_moves: string } | undefined> {
  return db.get('SELECT wdl, dtz, best_moves FROM tablebase_verified WHERE fen_normalized = ?', [normFen(fen)]);
}

interface LessonBody {
  kind: string; order?: number; level?: string; theme?: string; goal?: EndgameGoal; explanation?: string;
  positions?: Array<{ id: string; fen: string; solve_fen?: string; side_to_move?: Color; best_move_san?: string; line_san?: string[] }>;
}

/** FR-END-01: published endgame lessons, in curriculum order. */
export async function curriculum(db: Db): Promise<CurriculumPosition[]> {
  const rows = await db.all<{ id: string; title: string; body: string }>(
    "SELECT id, title, body FROM content_items WHERE content_type = 'ENDGAME_LESSON' AND published = 1");
  const out: CurriculumPosition[] = [];
  for (const r of rows) {
    const b = JSON.parse(r.body) as LessonBody;
    const goal: EndgameGoal = b.goal === 'DRAW' ? 'DRAW' : 'WIN';
    for (const p of b.positions ?? []) {
      const fen = p.solve_fen ?? p.fen;
      const row = pieceCount(fen) <= MAX_TB_PIECES ? await tbRow(db, fen) : undefined;
      const verification: EndgameVerification = row && wdlMatchesGoal(row.wdl, goal) ? 'TABLEBASE' : 'ENGINE';
      out.push({
        id: `${r.id}:${p.id}`, itemId: r.id, positionId: p.id, title: r.title, fen, playerColor: p.side_to_move ?? sideOf(fen), goal,
        verification, verificationLabel: VERIFICATION_LABEL[verification], pieces: pieceCount(fen), level: b.level ?? '', theme: b.theme ?? '',
        order: b.order ?? 999, explanation: b.explanation ?? '', bestSan: p.best_move_san ?? null, solutionSan: p.line_san ?? (p.best_move_san ? [p.best_move_san] : []),
      });
    }
  }
  return out.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
}

// ------------------------------------------------------------------------------------------------ Syzygy Torture
export interface TortureEntry extends CurriculumPosition { available: boolean; reason: string | null }

/** FR-END-02: online = all ≤ 7-piece curriculum positions; offline = pre-verified (tablebase_verified) ones only. */
export async function tortureList(db: Db, online: boolean): Promise<TortureEntry[]> {
  return (await curriculum(db)).filter((p) => p.pieces <= MAX_TB_PIECES).map((p) => {
    const available = online || p.verification === 'TABLEBASE';
    return { ...p, available, reason: available ? null : 'Needs internet: this position has no stored tablebase result yet' };
  });
}

export interface TortureFeedback {
  available: boolean; source: 'LIVE' | 'PRE_VERIFIED' | null; message: string;
  playerWdlBefore?: number; playerWdlAfter?: number; dtzAfter?: number | null; resultKept?: boolean; fiftyMoveWarning?: boolean;
  bestMovesBefore?: string[];
}

const WDL_WORD: Record<number, string> = { 2: 'winning', 1: 'winning, but the 50-move rule saves the defender', 0: 'a draw', [-1]: 'losing, but the 50-move rule saves you', [-2]: 'losing' };

/**
 * Exact feedback for the player's last move in an ENDGAME (teaching) game (FR-END-02, FR-END-05). Tournament games are
 * refused. Offline only positions with a stored tablebase result get feedback.
 */
export async function tortureFeedback(db: Db, tb: TablebasePort, online: boolean, gameId: string): Promise<TortureFeedback> {
  const g = await db.get<{ source: string; player_color: Color; status: string }>('SELECT source, player_color, status FROM games WHERE id = ?', [gameId]);
  if (!g) throw new Error('Unknown game');
  if (g.source !== 'IN_APP_ENDGAME') throw new Error('Exact tablebase feedback is only given in endgame practice (tournament games stay silent)');
  const mv = await db.get<{ fen_before: string; fen_after: string }>(
    'SELECT fen_before, fen_after FROM game_moves WHERE game_id = ? AND side = ? ORDER BY ply DESC LIMIT 1', [gameId, g.player_color]);
  if (!mv) return { available: false, source: null, message: 'Make a move first.' };
  if (pieceCount(mv.fen_before) > MAX_TB_PIECES) return { available: false, source: null, message: 'More than 7 pieces: no tablebase answer exists.' };
  const probe = async (fen: string): Promise<TablebaseResult | null> => tb.probe(fen, { interactive: true });
  const before = await probe(mv.fen_before);
  const after = await probe(mv.fen_after);
  if (!before || !after) {
    return { available: false, source: null, message: online ? 'The tablebase did not answer in time; keep playing.' : 'Exact feedback needs internet for positions that were not pre-verified.' };
  }
  const wb = before.wdl;
  const wa = -after.wdl; // after the move the opponent is to move
  const halfmoves = Number(mv.fen_after.split(' ')[4] ?? '0') || 0;
  const fiftyMoveWarning = wa > 0 && after.dtz !== null && Math.abs(after.dtz) + halfmoves > 100;
  const resultKept = wa >= wb;
  const parts = [resultKept ? `Good: the position is still ${WDL_WORD[wa] ?? 'unchanged'}.` : `That move changed the result: ${WDL_WORD[wb]} → ${WDL_WORD[wa]}.`];
  if (after.dtz !== null && wa !== 0) parts.push(`DTZ ${Math.abs(after.dtz)}.`);
  if (fiftyMoveWarning) parts.push('Careful: at this pace the 50-move rule would make it a draw.');
  return {
    available: true, source: online ? 'LIVE' : 'PRE_VERIFIED', message: parts.join(' '), playerWdlBefore: wb, playerWdlAfter: wa,
    dtzAfter: after.dtz, resultKept, fiftyMoveWarning, bestMovesBefore: before.bestMoves,
  };
}

// ------------------------------------------------------------------------------------------------ decomposition (FR-END-03)
export interface DecompositionSource { id: string; gameId: string; ply: number; fen: string; playerColor: Color; goal: EndgameGoal; eco: string | null; fromRepertoire: boolean }
export interface DecompositionStep {
  sourceId: string; index: number; total: number; fen: string; playerColor: Color; goal: EndgameGoal; pieces: number;
  label: string; stripped: string[]; done: boolean;
}

const ROLE_LETTER: Record<string, string> = { knight: 'n', bishop: 'b', rook: 'r', queen: 'q' };
const ROLE_NAME: Record<string, string> = { n: 'knights', b: 'bishops', r: 'rooks', q: 'queens' };

/** Board with only kings, pawns and the given piece letters (both colours); null when illegal or already over. */
export function stripTo(fen: string, keep: string[]): string | null {
  const setup = parseFen(fen);
  if (setup.isErr) return null;
  const s = setup.value;
  const remove: number[] = [];
  for (const [sq, piece] of s.board) {
    if (piece.role === 'king' || piece.role === 'pawn') continue;
    if (!keep.includes(ROLE_LETTER[piece.role]!)) remove.push(sq);
  }
  for (const sq of remove) s.board.take(sq);
  // Castling and en passant never matter in these endings.
  const pos = Chess.fromSetup({ ...s, castlingRights: SquareSet.empty(), epSquare: undefined });
  if (pos.isErr || pos.value.isEnd()) return null;
  return makeFen(pos.value.toSetup());
}

/** Strip → reintroduce sequence: kings+pawns, + minor pieces, + rooks, then the full position. */
export function decompositionSteps(source: DecompositionSource): Omit<DecompositionStep, 'done'>[] {
  const ladder: Array<{ keep: string[]; label: string }> = [
    { keep: [], label: 'Kings and pawns only' }, { keep: ['n', 'b'], label: 'Minor pieces back' },
    { keep: ['n', 'b', 'r'], label: 'Rooks back' }, { keep: ['n', 'b', 'r', 'q'], label: 'The full position from your game' },
  ];
  const present = new Set<string>();
  const setup = parseFen(source.fen);
  if (setup.isOk) for (const [, p] of setup.value.board) if (ROLE_LETTER[p.role]) present.add(ROLE_LETTER[p.role]!);
  const seen = new Set<string>();
  const fullKey = normFen(source.fen);
  const steps: Array<{ fen: string; label: string; stripped: string[] }> = [];
  for (const l of ladder) {
    const f = l.keep.length === 4 ? source.fen : stripTo(source.fen, l.keep);
    if (!f) continue;
    const k = normFen(f);
    if (seen.has(k) || (l.keep.length < 4 && k === fullKey)) continue; // the full position is always the last step
    seen.add(k);
    steps.push({ fen: f, label: l.label, stripped: [...present].filter((x) => !l.keep.includes(x)).map((x) => ROLE_NAME[x]!) });
  }
  return steps.map((s, index) => ({ sourceId: source.id, index, total: steps.length, fen: s.fen, playerColor: source.playerColor, goal: source.goal, pieces: pieceCount(s.fen), label: s.label, stripped: s.stripped }));
}

/** Endgames reached in the player's own games, repertoire openings first, newest first. */
export async function decompositionSources(db: Db, limit = 20): Promise<DecompositionSource[]> {
  const ecos = new Set((await db.all<{ eco_code: string }>(
    'SELECT DISTINCT n.eco_code FROM repertoire_nodes n JOIN repertoires r ON r.id = n.repertoire_id WHERE r.is_active = 1 AND n.eco_code IS NOT NULL')).map((r) => r.eco_code.toUpperCase()));
  const games = await db.all<{ id: string; player_color: Color; eco_code: string | null }>(
    "SELECT id, player_color, eco_code FROM games WHERE status = 'COMPLETED' AND source != 'IN_APP_ENDGAME' ORDER BY COALESCE(completed_at, started_at) DESC LIMIT 200");
  const out: DecompositionSource[] = [];
  for (const g of games) {
    const moves = await db.all<{ ply: number; fen_before: string; phase: string | null; eval_before_cp: number | null; side: Color }>(
      'SELECT ply, fen_before, phase, eval_before_cp, side FROM game_moves WHERE game_id = ? AND side = ? ORDER BY ply', [g.id, g.player_color]);
    const m = moves.find((x) => (x.phase ?? detectPhase(x.fen_before)) === 'ENDGAME' && pieceCount(x.fen_before) >= 4);
    if (!m) continue;
    const fromRepertoire = !!g.eco_code && ecos.has(g.eco_code.toUpperCase());
    out.push({ id: `${g.id}:${m.ply}`, gameId: g.id, ply: m.ply, fen: m.fen_before, playerColor: g.player_color,
      goal: (m.eval_before_cp ?? 0) >= 150 ? 'WIN' : 'DRAW', eco: g.eco_code, fromRepertoire });
  }
  return out.sort((a, b) => Number(b.fromRepertoire) - Number(a.fromRepertoire)).slice(0, limit);
}

async function stepDone(db: Db, fen: string): Promise<boolean> {
  const rows = await db.all<{ starting_fen: string }>("SELECT starting_fen FROM games WHERE source = 'IN_APP_ENDGAME' AND status = 'COMPLETED'");
  return rows.some((r) => normFen(r.starting_fen) === normFen(fen));
}

/** Next undone decomposition step (of `sourceId`, or of the best source that still has one). */
export async function decompositionNext(db: Db, sourceId?: string): Promise<DecompositionStep | null> {
  const sources = await decompositionSources(db);
  const ordered = sourceId ? sources.filter((s) => s.id === sourceId) : sources;
  for (const src of ordered) {
    for (const st of decompositionSteps(src)) if (!(await stepDone(db, st.fen))) return { ...st, done: false };
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ practical sparring (FR-END-04)
export interface EndgameSparringMetrics {
  kind: 'ENDGAME_SPARRING'; goal: EndgameGoal | null; outcome: 'WIN' | 'DRAW' | 'LOSS'; playerMoves: number; dtzAtStart: number | null;
  converted: boolean | null; conversionMoves: number | null; fortressHeld: boolean | null; maxHalfmoveClock: number;
  fiftyMoveRisk: boolean; fiftyMoveClaimed: boolean; termination: string | null;
}

/** Computes and stores games.resistance_metrics for a completed ENDGAME game. Returns null for other games. */
export async function recordSparringMetrics(db: Db, gameId: string): Promise<EndgameSparringMetrics | null> {
  const g = await db.get<{ source: string; status: string; result: string; player_color: Color; starting_fen: string; termination_reason: string | null }>(
    'SELECT source, status, result, player_color, starting_fen, termination_reason FROM games WHERE id = ?', [gameId]);
  if (!g || g.source !== 'IN_APP_ENDGAME' || g.status !== 'COMPLETED') return null;
  const moves = await db.all<{ side: Color; fen_after: string }>('SELECT side, fen_after FROM game_moves WHERE game_id = ? ORDER BY ply', [gameId]);
  const start = normFen(g.starting_fen);
  const lesson = (await curriculum(db)).find((p) => normFen(p.fen) === start);
  const steps = lesson ? [] : (await decompositionSources(db)).flatMap(decompositionSteps);
  const goal: EndgameGoal | null = lesson?.goal ?? steps.find((s) => normFen(s.fen) === start)?.goal ?? null;
  const won = (g.result === '1-0') === (g.player_color === 'WHITE') && g.result !== '1/2-1/2' && g.result !== '*';
  const outcome: EndgameSparringMetrics['outcome'] = g.result === '1/2-1/2' ? 'DRAW' : won ? 'WIN' : 'LOSS';
  const playerMoves = moves.filter((m) => m.side === g.player_color).length;
  const maxHalfmoveClock = moves.reduce((a, m) => Math.max(a, Number(m.fen_after.split(' ')[4] ?? '0') || 0), 0);
  const row = await tbRow(db, g.starting_fen);
  const term = g.termination_reason;
  const fiftyEnded = term === 'FIFTY_MOVE_CLAIM' || term === 'SEVENTY_FIVE_MOVE';
  const m: EndgameSparringMetrics = {
    kind: 'ENDGAME_SPARRING', goal, outcome, playerMoves, dtzAtStart: row?.dtz ?? null,
    converted: goal === 'WIN' ? outcome === 'WIN' : null, conversionMoves: goal === 'WIN' && outcome === 'WIN' ? playerMoves : null,
    fortressHeld: goal === 'DRAW' ? outcome !== 'LOSS' : null, maxHalfmoveClock,
    fiftyMoveRisk: goal === 'WIN' && (fiftyEnded || maxHalfmoveClock >= 80), fiftyMoveClaimed: goal === 'DRAW' && term === 'FIFTY_MOVE_CLAIM', termination: term,
  };
  await db.run('UPDATE games SET resistance_metrics = ? WHERE id = ?', [JSON.stringify(m), gameId]);
  return m;
}

export interface SparringSummary {
  games: number; conversionRate: number | null; avgConversionMoves: number | null; fortressRate: number | null;
  fiftyMoveIncidents: number; fiftyMoveClaims: number;
}

export async function sparringSummary(db: Db): Promise<SparringSummary> {
  const rows = await db.all<{ resistance_metrics: string | null }>("SELECT resistance_metrics FROM games WHERE source = 'IN_APP_ENDGAME' AND status = 'COMPLETED' AND resistance_metrics IS NOT NULL");
  const ms = rows.map((r) => JSON.parse(r.resistance_metrics!) as EndgameSparringMetrics).filter((m) => m.kind === 'ENDGAME_SPARRING');
  const wins = ms.filter((m) => m.goal === 'WIN');
  const draws = ms.filter((m) => m.goal === 'DRAW');
  const conv = wins.filter((m) => m.converted && m.conversionMoves !== null);
  return {
    games: ms.length,
    conversionRate: wins.length ? wins.filter((m) => m.converted).length / wins.length : null,
    avgConversionMoves: conv.length ? Math.round(conv.reduce((a, m) => a + m.conversionMoves!, 0) / conv.length) : null,
    fortressRate: draws.length ? draws.filter((m) => m.fortressHeld).length / draws.length : null,
    fiftyMoveIncidents: ms.filter((m) => m.fiftyMoveRisk).length, fiftyMoveClaims: ms.filter((m) => m.fiftyMoveClaimed).length,
  };
}
