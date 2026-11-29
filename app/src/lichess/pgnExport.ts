// Annotated PGN export (FR-LICH-10): [%eval], [%clk], [%cal] arrows and Root-Cause notes.
// Output can be shared, or pushed to a study with LichessStudies.pushGamePgn.
import { parseSquare } from 'chessops';
import { ChildNode, defaultGame, emptyHeaders, makeComment, makePgn, type CommentShape, type Evaluation, type PgnNodeData } from 'chessops/pgn';
import type { Db } from '../shared/platform';
import type { BoardArrow, Color } from '../shared/types';
import { fullMoveNumberAtPly, isStandardStart } from '../domain/startPosition';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export interface AnnotatedMove {
  san: string;
  /** Evaluation after the move, from WHITE's point of view (PGN convention). */
  evalCp?: number | null;
  evalMate?: number | null;
  evalDepth?: number;
  clockMs?: number | null;
  arrows?: BoardArrow[];
  comment?: string;
  nags?: number[];
}

export interface AnnotatedGameInput {
  /** Written in insertion order; Seven Tag Roster first is the caller's job (exportGamePgn does it). */
  headers: Array<[string, string]>;
  moves: AnnotatedMove[];
}

function arrowShapes(arrows: BoardArrow[] | undefined): CommentShape[] {
  const out: CommentShape[] = [];
  for (const a of arrows ?? []) {
    const from = parseSquare(a.orig); const to = parseSquare(a.dest);
    if (from !== undefined && to !== undefined) out.push({ color: a.brush, from, to });
  }
  return out;
}

export function buildAnnotatedPgn(input: AnnotatedGameInput): string {
  const game = defaultGame<PgnNodeData>(emptyHeaders);
  for (const [k, v] of input.headers) game.headers.set(k, v);
  let parent = game.moves;
  for (const m of input.moves) {
    let evaluation: Evaluation | undefined;
    if (typeof m.evalMate === 'number') evaluation = { mate: m.evalMate, depth: m.evalDepth };
    else if (typeof m.evalCp === 'number') evaluation = { pawns: m.evalCp / 100, depth: m.evalDepth };
    const comment = makeComment({
      text: m.comment?.replace(/[{}]/g, ''),
      shapes: arrowShapes(m.arrows),
      evaluation,
      clock: typeof m.clockMs === 'number' ? m.clockMs / 1000 : undefined,
    });
    const node = new ChildNode<PgnNodeData>({ san: m.san, comments: comment ? [comment] : undefined, nags: m.nags });
    parent.children.push(node);
    parent = node;
  }
  return makePgn(game);
}

const NAG_FOR_TIER: Record<string, number | undefined> = { INACCURACY: 6, MISTAKE: 2, BLUNDER: 4 }; // ?! ? ??

export interface ExportOptions {
  /**
   * Perspective of game_moves.eval_after_cp. Default 'MOVER' — the binding convention (shared/types.ts
   * EVAL_CONVENTION, written by services/analysisPipeline.ts); converted to White's view for [%eval].
   */
  evalPerspective?: 'MOVER' | 'WHITE';
  playerName?: string;
}

interface GameRow {
  id: string; source: string; external_id: string | null; player_color: Color; opponent_name: string;
  opponent_rating: number | null; player_rating_at_start: number | null; time_control_initial_sec: number;
  time_control_increment_sec: number; starting_fen: string; result: string; eco_code: string | null;
  opening_name: string | null; started_at: string; termination_reason: string | null;
}
interface MoveRow {
  id: string; ply: number; side: Color; san: string; clock_remaining_ms: number | null; eval_after_cp: number | null;
  analysis_depth: number | null; mistake_tier: string | null; is_root_cause: number; linked_terminal_move_id: string | null;
  board_arrows: string | null; layer1: string | null;
}

/** "12.Nf3" / "12...Nf6", numbered from the game's own starting position (FEN starts and black-to-move starts included). */
function moveLabel(ply: number, side: Color, san: string, startingFen: string = START_FEN): string {
  const n = fullMoveNumberAtPly(startingFen, ply);
  return side === 'WHITE' ? `${n}.${san}` : `${n}...${san}`;
}

/** Reads a stored game (+ autopsies) and returns annotated PGN text. */
export async function exportGamePgn(db: Db, gameId: string, opts: ExportOptions = {}): Promise<string> {
  const g = await db.get<GameRow>(
    `SELECT id, source, external_id, player_color, opponent_name, opponent_rating, player_rating_at_start, time_control_initial_sec,
            time_control_increment_sec, starting_fen, result, eco_code, opening_name, started_at, termination_reason
     FROM games WHERE id = ?`, [gameId]);
  if (!g) throw new Error('Unknown game');
  const moves = await db.all<MoveRow>(
    `SELECT m.id, m.ply, m.side, m.san, m.clock_remaining_ms, m.eval_after_cp, m.analysis_depth, m.mistake_tier, m.is_root_cause,
            m.linked_terminal_move_id, a.board_arrows, a.layer1_tactical_refutation AS layer1
     FROM game_moves m LEFT JOIN coaching_autopsies a ON a.game_move_id = m.id
     WHERE m.game_id = ? ORDER BY m.ply`, [gameId]);
  const profile = await db.get<{ display_name: string }>('SELECT display_name FROM player_profile WHERE id = 1');
  const me = opts.playerName ?? profile?.display_name ?? 'Player';
  const white = g.player_color === 'WHITE' ? me : g.opponent_name;
  const black = g.player_color === 'WHITE' ? g.opponent_name : me;
  const wElo = g.player_color === 'WHITE' ? g.player_rating_at_start : g.opponent_rating;
  const bElo = g.player_color === 'WHITE' ? g.opponent_rating : g.player_rating_at_start;

  const headers: Array<[string, string]> = [
    ['Event', g.source === 'OTB_PGN_UPLOAD' ? 'OTB game' : g.source.startsWith('LICHESS') ? 'Lichess game' : 'Grandmaster Forge training game'],
    ['Site', g.source === 'LICHESS_IMPORT' && g.external_id ? `https://lichess.org/${g.external_id}` : '?'],
    ['Date', g.started_at.slice(0, 10).replace(/-/g, '.')],
    ['Round', '-'],
    ['White', white], ['Black', black], ['Result', g.result],
  ];
  if (wElo) headers.push(['WhiteElo', String(wElo)]);
  if (bElo) headers.push(['BlackElo', String(bElo)]);
  if (g.time_control_initial_sec > 0) headers.push(['TimeControl', `${g.time_control_initial_sec}+${g.time_control_increment_sec}`]);
  if (g.eco_code) headers.push(['ECO', g.eco_code]);
  if (g.opening_name) headers.push(['Opening', g.opening_name]);
  if (g.termination_reason) headers.push(['Termination', g.termination_reason]);
  if (!isStandardStart(g.starting_fen)) headers.push(['SetUp', '1'], ['FEN', g.starting_fen]);
  headers.push(['Annotator', 'Grandmaster Forge']);

  const byId = new Map(moves.map((m) => [m.id, m]));
  const perspective = opts.evalPerspective ?? 'MOVER';
  const annotated: AnnotatedMove[] = moves.map((m) => {
    const notes: string[] = [];
    if (m.layer1) notes.push(m.layer1);
    if (m.is_root_cause === 1) {
      const t = m.linked_terminal_move_id ? byId.get(m.linked_terminal_move_id) : undefined;
      notes.push(t
        ? `Root cause: the problem that decided ${moveLabel(t.ply, t.side, t.san, g.starting_fen)} started here.`
        : 'Root cause: the real problem started with this move.');
    }
    const evalCp = m.eval_after_cp === null ? null
      : perspective === 'WHITE' || m.side === 'WHITE' ? m.eval_after_cp : -m.eval_after_cp;
    const nag = m.mistake_tier ? NAG_FOR_TIER[m.mistake_tier] : undefined;
    return {
      san: m.san, evalCp, evalDepth: m.analysis_depth ?? undefined, clockMs: m.clock_remaining_ms,
      arrows: m.board_arrows ? (JSON.parse(m.board_arrows) as BoardArrow[]) : undefined,
      comment: notes.length ? notes.join(' ') : undefined, nags: nag ? [nag] : undefined,
    };
  });
  return buildAnnotatedPgn({ headers, moves: annotated });
}
