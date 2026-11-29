// Bundled puzzle pack format "gmf-puzzle-ndjson/1" (C-3) — portable: no Node imports, so the app can copy these
// few functions verbatim (or import them) for its first-run importer.
//
// Files (served from the app's static assets, `app/public/packs/` → `<webroot>/packs/`):
//   puzzles.manifest.json   PuzzlePackManifest (below), small, fetched first
//   puzzles.ndjson.gz       gzip of newline-delimited JSON; ONE JSON ARRAY PER LINE, column order = PACK_COLUMNS:
//     [puzzle_id, fen, moves "m1 m2 …" (UCI, [0] is the opponent's setup move), rating, rating_deviation,
//      popularity, nb_plays, themes "t1 t2 …", opening_tags "o1 o2 …", game_url ("" when none)]
// The importer feeds table `puzzles` (+ `puzzle_themes`, `puzzle_openings`) of 001_initial.sql.

export const PACK_FORMAT = 'gmf-puzzle-ndjson/1';
export const MANIFEST_SCHEMA = 'gmf-puzzle-pack-manifest/1';
export const PACK_COLUMNS = ['puzzle_id', 'fen', 'moves', 'rating', 'rating_deviation', 'popularity', 'nb_plays', 'themes', 'opening_tags', 'game_url'] as const;

/** In-memory form of one pack line. */
export interface PackPuzzle {
  puzzle_id: string;
  fen: string;
  moves: string[];
  rating: number;
  rating_deviation: number;
  popularity: number;
  nb_plays: number;
  themes: string[];
  opening_tags: string[];
  game_url: string | null;
}

export interface PuzzlePackManifest {
  schema: typeof MANIFEST_SCHEMA;
  pack_id: string;
  format: typeof PACK_FORMAT;
  columns: readonly string[];
  generated_at: string;
  source: { name: string; license: 'CC0-1.0'; url: string | null; dump_date: string | null; input_sha256: string; input_bytes: number; input_rows: number };
  slice: { min_rating: number; max_rating: number; max_count: number | null; bucket: number; min_plays: number; min_popularity: number; max_rating_deviation: number; selection: string };
  counts: { puzzles: number; theme_rows: number; opening_rows: number };
  rating: { min: number; max: number };
  per_bucket: Record<string, number>;
  files: Array<{ path: string; role: 'ndjson-gz' | 'sqlite'; sha256: string; bytes: number }>;
  /** Table DDL the pack was built against (001_initial.sql). */
  schema_version_required: number;
}

export function encodePuzzle(p: PackPuzzle): string {
  return JSON.stringify([p.puzzle_id, p.fen, p.moves.join(' '), p.rating, p.rating_deviation, p.popularity, p.nb_plays, p.themes.join(' '), p.opening_tags.join(' '), p.game_url ?? '']);
}

/** Parses one pack line; throws on a malformed line (the importer must abort and import nothing). */
export function decodePuzzle(line: string): PackPuzzle {
  const a = JSON.parse(line) as unknown[];
  if (!Array.isArray(a) || a.length !== PACK_COLUMNS.length) throw new Error(`bad pack line (expected ${PACK_COLUMNS.length} columns)`);
  const [id, fen, moves, rating, rd, pop, plays, themes, openings, url] = a;
  if (typeof id !== 'string' || typeof fen !== 'string' || typeof moves !== 'string' || typeof themes !== 'string' || typeof openings !== 'string' || typeof url !== 'string')
    throw new Error(`bad pack line types for ${String(id)}`);
  for (const n of [rating, rd, pop, plays]) if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error(`bad pack line numbers for ${id}`);
  const split = (t: string) => t.split(' ').filter(Boolean);
  const mv = split(moves);
  if (mv.length < 2) throw new Error(`puzzle ${id} has fewer than 2 moves`);
  return { puzzle_id: id, fen, moves: mv, rating: rating as number, rating_deviation: rd as number, popularity: pop as number, nb_plays: plays as number, themes: split(themes), opening_tags: split(openings), game_url: url || null };
}

/** The exact statements the importer runs per puzzle (INSERT OR IGNORE keeps re-imports idempotent). */
export const IMPORT_SQL = {
  puzzle: 'INSERT OR IGNORE INTO puzzles (puzzle_id, fen, moves_uci, rating, rating_deviation, popularity, nb_plays, themes, opening_tags, game_url) VALUES (?,?,?,?,?,?,?,?,?,?)',
  theme: 'INSERT OR IGNORE INTO puzzle_themes (puzzle_id, theme) VALUES (?,?)',
  opening: 'INSERT OR IGNORE INTO puzzle_openings (puzzle_id, opening_tag) VALUES (?,?)',
} as const;

/** Bind parameters for IMPORT_SQL.puzzle: moves/themes/opening_tags are stored as JSON arrays (CHECK json_valid). */
export function puzzleParams(p: PackPuzzle): unknown[] {
  return [p.puzzle_id, p.fen, JSON.stringify(p.moves), p.rating, p.rating_deviation, p.popularity, p.nb_plays, JSON.stringify(p.themes), JSON.stringify(p.opening_tags), p.game_url];
}

/** Marker row in audit_log so the first-run import runs once per pack. */
export const IMPORT_AUDIT_EVENT = 'PUZZLE_PACK_IMPORTED';
