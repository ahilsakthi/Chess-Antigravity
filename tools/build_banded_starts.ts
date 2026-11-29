// tools/build_banded_starts.ts — engine-verified, eval-banded START POSITIONS for the handicap labs (build guide H-9):
//   SWINDLE    (FR-TOUR-03)  the player is worse:  -3.0 .. -5.5 pawns, from the player's (side to move) point of view
//   CONVERSION (FR-TOUR-03)  the player is better: +1.3 .. +2.2 pawns, same perspective
//   TORTURE    (FR-OPEN / BRD 1b "start down material")  the player is down material but alive: -1.5 .. -4.0 pawns
//              (the BRD names no number for Torture; this band is a proposal recorded in the output and in the hand-off).
//
// How: rich real middlegame positions that already ship in content/** (opening briefings, structure playbooks, model-game and
// exercise positions) are handicapped by removing material from the right side (a knight, a rook, pawns ...). Every candidate is
// screened at a low depth and kept only if the Stockfish evaluation is still inside the band at the verification depth AND at an
// intermediate depth (so a borderline depth artefact cannot slip through). Each kept position is stored for BOTH colours
// (mirror image, re-verified) so the player can pick White or Black and always moves first.
//
// Usage: node --experimental-strip-types tools/build_banded_starts.ts [--out content/modes/_banded_starts.json]
//          [--screen-depth 10] [--verify-depth 18] [--per-mode 16] [--seed 1]
//        node --experimental-strip-types tools/build_banded_starts.ts --check [--file content/modes/_banded_starts.json] [--depth 16]
//
// The output file name starts with "_" so tools/lib/content.ts (the content-item loader) ignores it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseFen, makeFen } from 'chessops/fen';
import { Chess } from 'chessops/chess';
import { SquareSet } from 'chessops/squareSet';
import type { Piece, Role, Square } from 'chessops/types';
import { fenOf, lineCp, positionFromFen } from './lib/chess.ts';
import { cachedAnalyser, EngineCache, engineFingerprint, loadNodeEngine, type Analyser } from './lib/engine.ts';
import { loadContent } from './lib/content.ts';
import { parseArgs } from './verify_content.ts';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const BANDED_SCHEMA = 'gmf-banded-starts/1';

export type BandedMode = 'SWINDLE' | 'CONVERSION' | 'TORTURE';
/** Inclusive centipawn band from the side-to-move (the player) perspective. */
export const BANDS: Record<BandedMode, { minCp: number; maxCp: number; source: string }> = {
  SWINDLE: { minCp: -550, maxCp: -300, source: 'BRD FR-TOUR-03: -3.0 to -5.5' },
  CONVERSION: { minCp: 130, maxCp: 220, source: 'BRD FR-TOUR-03: +1.3 to +2.2' },
  TORTURE: { minCp: -400, maxCp: -150, source: 'PROPOSAL (the BRD gives no number for Asymmetric Torture): -1.5 to -4.0' },
};

export interface BandedPlacement { fen: string; evalCp: number; evalCpMid: number; depth: number }
export interface BandedEntry {
  id: string;
  mode: BandedMode;
  /** content item / position this start was derived from. */
  source: string;
  /** What was taken off the board, in plain words (shown to the player). */
  summary: string;
  /** One verified placement per player colour; the player (side to move) always moves first. */
  placements: { WHITE: BandedPlacement; BLACK: BandedPlacement };
}
export interface BandedFile {
  schema: typeof BANDED_SCHEMA;
  generated_by: string;
  engine: string;
  screen_depth: number;
  verify_depth: number;
  bands: typeof BANDS;
  entries: BandedEntry[];
}

// ------------------------------------------------------------------ board editing
const VALUE: Partial<Record<Role, number>> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9 };
const ROLE_WORD: Record<string, string> = { pawn: 'a pawn', knight: 'a knight', bishop: 'a bishop', rook: 'a rook', queen: 'the queen' };

/** Vertical mirror with colours swapped: the same position seen from the other side. Eval from the mover's view is unchanged. */
export function mirrorFen(fen: string): string {
  const parsed = parseFen(fen);
  if (parsed.isErr) throw new Error(`invalid FEN: ${fen}`);
  const s = parsed.value;
  const out = parseFen(makeFen(s)).unwrap();
  out.board.clear();
  for (const [sq, pc] of s.board) {
    const file = sq & 7, rank = sq >> 3;
    out.board.set((7 - rank) * 8 + file, { role: pc.role, color: pc.color === 'white' ? 'black' : 'white' } as Piece);
  }
  out.turn = s.turn === 'white' ? 'black' : 'white';
  let cr = SquareSet.empty();
  for (const sq of s.castlingRights) cr = cr.with((7 - (sq >> 3)) * 8 + (sq & 7));
  out.castlingRights = cr;
  out.epSquare = s.epSquare === undefined ? undefined : (7 - (s.epSquare >> 3)) * 8 + (s.epSquare & 7);
  return makeFen(out);
}

interface Edit { remove: Square[]; summary: string }

/** Applies removals to the side `target`; returns the new legal FEN or null. Castling rights of removed rooks go too. */
export function applyRemoval(fen: string, remove: readonly Square[]): string | null {
  const parsed = parseFen(fen);
  if (parsed.isErr) return null;
  const s = parsed.value;
  for (const sq of remove) { if (!s.board.has(sq)) return null; s.board.take(sq); s.castlingRights = s.castlingRights.without(sq); }
  s.epSquare = undefined;
  s.halfmoves = 0;
  const pos = Chess.fromSetup(s);
  if (pos.isErr) return null;
  const p = pos.value;
  if (p.isEnd() || p.isCheck()) return null; // the player must not start in check; no terminal positions
  // The other side must not be in check either (Chess.fromSetup already rejects that: the side NOT to move cannot be attacked).
  return fenOf(p);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function describe(pos: Chess, remove: readonly Square[]): string {
  const counts = new Map<Role, number>();
  for (const sq of remove) { const r = pos.board.getRole(sq)!; counts.set(r, (counts.get(r) ?? 0) + 1); }
  const parts: string[] = [];
  for (const [role, n] of counts) parts.push(n === 1 ? ROLE_WORD[role]! : `${n === 2 ? 'two' : String(n)} ${role === 'pawn' ? 'pawns' : `${role}s`}`);
  return parts.join(' and ');
}

/** Deterministic list of material edits for one colour of `pos` (all single removals + sampled pairs). */
export function editsFor(pos: Chess, color: 'white' | 'black', rng: () => number): Edit[] {
  const own: Array<{ sq: Square; role: Role }> = [];
  for (const sq of pos.board[color]) { const role = pos.board.getRole(sq)!; if (role !== 'king') own.push({ sq, role }); }
  const pawns = own.filter((p) => p.role === 'pawn');
  const minors = own.filter((p) => p.role === 'knight' || p.role === 'bishop');
  const majors = own.filter((p) => p.role === 'rook' || p.role === 'queen');
  const edits: Edit[] = [];
  const add = (list: Array<{ sq: Square; role: Role }>) => edits.push({ remove: list.map((x) => x.sq), summary: '' });
  for (const p of own) add([p]);
  const pick = <T,>(xs: T[]): T | undefined => xs[Math.floor(rng() * xs.length)];
  for (let i = 0; i < 6 && pawns.length >= 2; i++) { const a = pick(pawns)!; const b = pick(pawns.filter((x) => x.sq !== a.sq))!; add([a, b]); }
  for (let i = 0; i < 6 && minors.length && pawns.length; i++) add([pick(minors)!, pick(pawns)!]);
  for (let i = 0; i < 3 && majors.length && pawns.length; i++) add([pick(majors)!, pick(pawns)!]);
  for (let i = 0; i < 3 && minors.length >= 2; i++) { const a = pick(minors)!; add([a, pick(minors.filter((x) => x.sq !== a.sq))!]); }
  return edits;
}

export const materialPoints = (list: Array<Role>): number => list.reduce((n, r) => n + (VALUE[r] ?? 0), 0);

// ------------------------------------------------------------------ evaluation
async function evalMover(an: Analyser, fen: string, depth: number): Promise<number> {
  const r = await an.analyse(fen, { depth, multiPv: 1 });
  const l = r.lines[0];
  return l ? lineCp(l) : 0;
}
const inBand = (mode: BandedMode, cp: number) => cp >= BANDS[mode].minCp && cp <= BANDS[mode].maxCp;
const near = (mode: BandedMode, cp: number, margin: number) => cp >= BANDS[mode].minCp - margin && cp <= BANDS[mode].maxCp + margin;

interface Source { id: string; fen: string }

/** Rich real positions already shipped as content (≥ 24 pieces, side to move not in check). */
export function loadSources(contentDir: string): Source[] {
  const { items } = loadContent(contentDir);
  const out: Source[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const positions = (it.doc as { positions?: Array<{ id: string; fen: string }> }).positions ?? [];
    for (const p of positions) {
      let pos: Chess;
      try { pos = positionFromFen(p.fen); } catch { continue; }
      if (pos.board.occupied.size() < 24 || pos.isCheck()) continue;
      const key = fenOf(pos).split(' ').slice(0, 4).join(' ');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id: `${it.doc.id}#${p.id}`, fen: fenOf(pos) });
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export interface BuildOptions { screenDepth: number; verifyDepth: number; midDepth: number; perMode: number; seed: number; log?: (m: string) => void }

export async function buildBandedStarts(an: Analyser, sources: Source[], o: BuildOptions): Promise<BandedEntry[]> {
  const log = o.log ?? (() => undefined);
  const rng = mulberry32(o.seed);
  const out: BandedEntry[] = [];
  const modes: BandedMode[] = ['SWINDLE', 'CONVERSION', 'TORTURE'];
  for (const mode of modes) {
    const found: Array<BandedEntry & { sourceKey: string }> = [];
    const perSource = new Map<string, number>();
    for (const src of sources) {
      if (found.length >= o.perMode * 3) break;
      const pos = positionFromFen(src.fen);
      // The mover M is the player. Swindle / Torture take material from M, Conversion from the opponent.
      const mover = pos.turn;
      const edited = mode === 'CONVERSION' ? (mover === 'white' ? 'black' : 'white') : mover;
      const edits = editsFor(pos, edited, rng);
      for (const e of edits) {
        const fen = applyRemoval(src.fen, e.remove);
        if (!fen) continue;
        if (materialPoints(e.remove.map((sq) => pos.board.getRole(sq)!)) < (mode === 'CONVERSION' ? 1 : 2)) continue;
        const screen = await evalMover(an, fen, o.screenDepth);
        if (!near(mode, screen, 150)) continue;
        const mid = await evalMover(an, fen, o.midDepth);
        if (!inBand(mode, mid)) continue;
        const deep = await evalMover(an, fen, o.verifyDepth);
        if (!inBand(mode, deep)) continue;
        // Normalise to "the player is White and moves first", then verify the mirror (the Black placement) the same way.
        const whiteFen = mover === 'white' ? fen : mirrorFen(fen);
        const blackFen = mirrorFen(whiteFen);
        const wMid = whiteFen === fen ? mid : await evalMover(an, whiteFen, o.midDepth);
        const wDeep = whiteFen === fen ? deep : await evalMover(an, whiteFen, o.verifyDepth);
        const bMid = await evalMover(an, blackFen, o.midDepth);
        const bDeep = await evalMover(an, blackFen, o.verifyDepth);
        if (![wMid, wDeep, bMid, bDeep].every((cp) => inBand(mode, cp))) continue;
        if (found.some((f) => f.placements.WHITE.fen === whiteFen)) continue; // the same position reached by two edits
        const summary = describe(pos, e.remove);
        found.push({
          id: '', mode, source: src.id, sourceKey: src.id, summary,
          placements: {
            WHITE: { fen: whiteFen, evalCp: wDeep, evalCpMid: wMid, depth: o.verifyDepth },
            BLACK: { fen: blackFen, evalCp: bDeep, evalCpMid: bMid, depth: o.verifyDepth },
          },
        });
        perSource.set(src.id, (perSource.get(src.id) ?? 0) + 1);
        log(`${mode} ${src.id} -${summary}: screen ${screen}, mid ${mid}, deep ${deep}`);
        if ((perSource.get(src.id) ?? 0) >= 3) break;
      }
    }
    // Diversity: round-robin over sources, then keep `perMode`.
    const bySource = new Map<string, typeof found>();
    for (const f of found) bySource.set(f.sourceKey, [...(bySource.get(f.sourceKey) ?? []), f]);
    const picked: typeof found = [];
    for (let round = 0; picked.length < o.perMode && round < 4; round++) {
      for (const list of bySource.values()) { const f = list[round]; if (f && picked.length < o.perMode) picked.push(f); }
    }
    picked.forEach((f, i) => { const { sourceKey: _k, ...rest } = f; out.push({ ...rest, id: `${mode.toLowerCase().slice(0, 3)}-${String(i + 1).padStart(3, '0')}` }); });
  }
  return out;
}

export interface CheckProblem { id: string; colour: 'WHITE' | 'BLACK'; message: string }

/** Re-verifies a committed file: schema, legality, side to move = player's colour, eval inside the band at `depth`. */
export async function checkBandedFile(an: Analyser, file: BandedFile, depth: number, only?: (e: BandedEntry) => boolean): Promise<CheckProblem[]> {
  const problems: CheckProblem[] = [];
  for (const e of file.entries.filter(only ?? (() => true))) {
    for (const colour of ['WHITE', 'BLACK'] as const) {
      const p = e.placements[colour];
      try {
        const pos = positionFromFen(p.fen);
        if (pos.turn !== (colour === 'WHITE' ? 'white' : 'black')) { problems.push({ id: e.id, colour, message: 'player is not the side to move' }); continue; }
        const cp = await evalMover(an, p.fen, depth);
        if (!near(e.mode, cp, 40)) problems.push({ id: e.id, colour, message: `eval ${cp} cp outside the ${e.mode} band at depth ${depth}` });
      } catch (err) { problems.push({ id: e.id, colour, message: (err as Error).message }); }
    }
  }
  return problems;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cacheDir = resolve(String(args['cache-dir'] ?? join(REPO_ROOT, 'tools/.cache')));
  const cache = new EngineCache(join(cacheDir, 'engine-cache.json'), engineFingerprint());
  const eng = await loadNodeEngine();
  const an = cachedAnalyser(eng, cache);
  try {
    if (args.check) {
      const file = resolve(String(args.file ?? join(REPO_ROOT, 'content/modes/_banded_starts.json')));
      const data = JSON.parse(readFileSync(file, 'utf8')) as BandedFile;
      const problems = await checkBandedFile(an, data, Number(args.depth ?? 16));
      if (problems.length) { for (const p of problems) console.error(`FAIL ${p.id} ${p.colour}: ${p.message}`); process.exitCode = 1; } else console.log(`OK: ${data.entries.length} banded starts verified`);
      return;
    }
    const screenDepth = Number(args['screen-depth'] ?? 10);
    const verifyDepth = Number(args['verify-depth'] ?? 18);
    const out = resolve(String(args.out ?? join(REPO_ROOT, 'content/modes/_banded_starts.json')));
    const sources = loadSources(join(REPO_ROOT, 'content'));
    console.log(`${sources.length} source positions`);
    const entries = await buildBandedStarts(an, sources, {
      screenDepth, midDepth: Math.max(screenDepth + 1, Math.round((screenDepth + verifyDepth) / 2)), verifyDepth,
      perMode: Number(args['per-mode'] ?? 16), seed: Number(args.seed ?? 1), log: (m) => console.log(m),
    });
    const file: BandedFile = { schema: BANDED_SCHEMA, generated_by: 'tools/build_banded_starts.ts', engine: engineFingerprint(), screen_depth: screenDepth, verify_depth: verifyDepth, bands: BANDS, entries };
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`);
    for (const m of ['SWINDLE', 'CONVERSION', 'TORTURE'] as const) console.log(`${m}: ${entries.filter((e) => e.mode === m).length} positions`);
    console.log(`wrote ${out}`);
  } finally { cache.save(); await eng.quit(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e); process.exit(2); });
