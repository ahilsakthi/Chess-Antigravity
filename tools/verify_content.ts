// tools/verify_content.ts — build-time verification of Claude-authored content (BRD §3.10, D-18, FR-MID-08).
//
// Checks, per item:
//   1. Legality — every SAN/UCI move (origin_line, prelude, best_move, line, accepted/wrong moves, alternatives)
//      is legal from its stated position (chessops); FEN valid and side_to_move consistent; prose SAN guardrail.
//   2. Engine agreement — best_move / accepted moves / recommended line moves are the engine's top choice or within
//      the near-equal band (ΔW < 3%) at --depth; "wrong" moves really lose ≥ 7% win probability; only-move claims
//      have a ≥ 250 cp gap to the 2nd best move (FR-MID-05).
//   3. Evaluation wording — eval claims match content/eval_wording.json bands; prose phrases from that table must be
//      backed by a verified claim in the same item.
//   4. Tablebase — every ≤ 7-piece result claim matches Syzygy (Lichess tablebase via an injectable HttpClient).
//      Without network: SKIPPED_OFFLINE (item = PASS_PENDING_TABLEBASE); with --require-tablebase that is a failure.
//   5. Template coverage — delegates to COACH's checkTemplateCoverage() when content/templates is populated.
//   6. Licence — source + licence recorded; only CC0 / public domain / own work; historical attributions flagged.
// Determinism (C-2): one thread, fixed Hash, `ucinewgame` before every search, so a search is a pure function of
// (fen, depth, MultiPV). Items whose ΔW lands within ±0.5 percentage points of a threshold (3% near-equal, 7% wrong)
// are re-searched at a higher depth (--escalate-depth, default depth+6) and the deeper verdict decides.
// Passing items are cached by content hash + engine build + settings (tools/.cache/verify-cache.json).
// Exit code 1 on any failure. Writes a JSON report (default content/verify_report.json).
//
// Usage: node --experimental-strip-types tools/verify_content.ts [--depth 24] [--jobs 2] [--offline]
//        [--require-tablebase] [--require-templates] [--require-source-check] [--report path] [--content dir]
//        [--only id1,id2] [--no-cache] [--cache path] [--escalate-depth N] [--tolerance 0.5]
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { HttpClient } from '../app/src/shared/platform.ts';
import type { AnalysisResult } from '../app/src/shared/types.ts';
import {
  INITIAL_FEN, MATE_CP, NEAR_EQUAL_DW, ONLY_MOVE_GAP_CP, WRONG_MOVE_DW, bareSan, hasPieceImbalance, lineCp,
  normalizeFen, playLine, positionFromFen, sideToMove, winProb, pieceCount, hasCastlingRights,
} from './lib/chess.ts';
import {
  ALLOWED_LICENSES, PILLARS, PROSE_SAN_RE, distanceToEdge, inBand, loadContent, loadEvalWording, proseStrings,
  type ContentItemDoc, type EvalWordingTable, type LoadedItem, type VerifiablePosition,
} from './lib/content.ts';
import { cachedAnalyser, EngineCache, engineFingerprint, loadNodeEngine, type Analyser } from './lib/engine.ts';
import { FileItemCache, verifyCacheKey, sha256Hex, type ItemResultCache } from './lib/verifyCache.ts';
import { createFetchHttpClient, offlineHttpClient } from './lib/http.ts';
import {
  createTablebaseProber, expectedToWdl, resultPreservingMoves, tablebaseEligible, type TablebaseProber,
} from './lib/tablebase.ts';

export const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

export type CheckStatus = 'PASS' | 'FAIL' | 'WARN' | 'SKIPPED_OFFLINE' | 'NOT_APPLICABLE';
export type ItemStatus = 'PASS' | 'PASS_PENDING_TABLEBASE' | 'FAIL';

export interface CheckResult { status: CheckStatus; messages: string[] }
export interface PositionReport {
  id: string;
  fen: string;
  analysed_fen?: string;
  engine?: {
    depth_reached: number;
    pv1?: { san: string; cp: number };
    pv2?: { san: string; cp: number };
    eval_cp_white?: number;
    /** Checks whose ΔW was inside the tolerance band and were decided at the escalation depth. */
    escalated?: string[];
  };
  tablebase?: { status: string; category?: string; wdl?: number | null; dtz?: number | null; best_moves?: string[] };
}
export interface ItemReport {
  id: string;
  file: string;
  kind: string;
  hash: string;
  status: ItemStatus;
  checks: Record<'schema' | 'legality' | 'engine' | 'eval_wording' | 'tablebase' | 'licence' | 'source_check', CheckResult>;
  positions: PositionReport[];
  warnings: string[];
}
export interface VerifyReport {
  tool: 'verify_content';
  version: 1;
  generated_at: string;
  depth_requested: number;
  depth_min_reached: number | null;
  engine: string;
  tablebase_mode: 'online' | 'offline';
  /** Determinism / performance settings (C-2). */
  determinism?: { engine_id: string; ucinewgame_per_search: boolean; escalate_depth: number; tolerance_band_pct: number };
  cache?: { item_hits: number; item_misses: number };
  escalations?: number;
  flags: { require_tablebase: boolean; require_templates: boolean; require_source_check: boolean };
  summary: { items: number; passed: number; pending_tablebase: number; failed: number; load_errors: number };
  global_checks: { load: CheckResult; template_coverage: CheckResult };
  items: ItemReport[];
  ok: boolean;
}

export interface VerifyOptions {
  contentDir: string;
  evalWordingPath?: string;
  depth: number;
  /** One analyser per parallel worker (each must be an independent engine). */
  analysers: Analyser[];
  engineLabel?: string;
  http: HttpClient;
  tablebaseMode?: 'online' | 'offline';
  requireTablebase?: boolean;
  requireTemplates?: boolean;
  requireSourceCheck?: boolean;
  /** Depth used to re-verify checks that land inside the tolerance band (default: depth + 6). */
  escalateDepth?: number;
  /** Half-width (percentage points of win probability) of the band around a threshold that triggers escalation. */
  toleranceBand?: number;
  /** Identity of the engine build (cache key). */
  engineId?: string;
  /** Item-level result cache (PASS reports only). */
  itemCache?: ItemResultCache;
  tablebaseDelayMs?: number;
  tablebaseRetry429Ms?: number;
  /** Override the template coverage hook (tests). */
  templateCoverage?: () => Promise<CheckResult>;
  repoRoot?: string;
  only?: string[];
  log?: (msg: string) => void;
}

const newCheck = (): CheckResult => ({ status: 'NOT_APPLICABLE', messages: [] });
function fail(c: CheckResult, msg: string) { c.status = 'FAIL'; c.messages.push(msg); }
function pass(c: CheckResult, msg?: string) { if (c.status === 'NOT_APPLICABLE') c.status = 'PASS'; if (msg) c.messages.push(msg); }
function warn(c: CheckResult, msg: string) { if (c.status === 'NOT_APPLICABLE' || c.status === 'PASS') c.status = 'WARN'; c.messages.push(msg); }

const isStrArr = (v: unknown, min = 0): v is string[] => Array.isArray(v) && v.length >= min && v.every((x) => typeof x === 'string' && x.trim().length > 0);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const ECO_RE = /^[A-E]\d\d(-[A-E]\d\d)?$/;

// ------------------------------------------------------------------ schema
export function checkSchema(doc: ContentItemDoc): string[] {
  const e: string[] = [];
  if (!isStr(doc.id) || !/^[a-z0-9][a-z0-9-]*$/.test(doc.id)) e.push('id must be lower-case kebab-case');
  if (!isStr(doc.title)) e.push('title required');
  if (!Array.isArray(doc.positions) || doc.positions.length === 0) e.push('positions[] required (≥ 1)');
  const posIds = new Set<string>();
  for (const p of doc.positions ?? []) {
    if (!isStr(p.id)) e.push('every position needs an id');
    else if (posIds.has(p.id)) e.push(`duplicate position id ${p.id}`); else posIds.add(p.id);
    if (!isStr(p.fen)) e.push(`${p.id}: fen required`);
    if (p.side_to_move !== 'WHITE' && p.side_to_move !== 'BLACK') e.push(`${p.id}: side_to_move must be WHITE|BLACK`);
    for (const k of ['prelude', 'line', 'accepted_moves', 'wrong_moves', 'origin_line'] as const)
      if (p[k] !== undefined && !isStrArr(p[k])) e.push(`${p.id}: ${k} must be an array of moves`);
    if (p.alternatives !== undefined && !(Array.isArray(p.alternatives) && p.alternatives.every((a) => isStrArr(a, 1)))) e.push(`${p.id}: alternatives must be arrays of moves`);
    if (p.check_line_moves !== undefined && !['hero', 'all', 'first'].includes(p.check_line_moves)) e.push(`${p.id}: check_line_moves must be hero|all|first`);
    if (p.tablebase !== undefined && !['WIN', 'DRAW', 'LOSS', 'CURSED_WIN', 'BLESSED_LOSS'].includes(p.tablebase?.expected)) e.push(`${p.id}: tablebase.expected invalid`);
  }
  const ps = doc.positions ?? [];
  switch (doc.kind) {
    case 'STRUCTURE_PLAYBOOK': {
      if (!isStr(doc.structure_tag)) e.push('structure_tag required');
      if (!isStr(doc.summary)) e.push('summary required');
      const two = (k: string, min: number) => {
        const v = doc[k] as { white?: unknown; black?: unknown } | undefined;
        if (!v || !isStrArr(v.white, min) || !isStrArr(v.black, min)) e.push(`${k}.white/.black required (≥ ${min} each)`);
      };
      two('plans', 2); two('pawn_breaks', 1); two('ideal_squares', 1);
      if (!isStrArr(doc.good_trades, 1)) e.push('good_trades required');
      if (!isStrArr(doc.bad_trades, 1)) e.push('bad_trades required');
      if (!isStrArr(doc.eco_codes, 1) || !(doc.eco_codes as string[]).every((c) => ECO_RE.test(c))) e.push('eco_codes required (e.g. "D35")');
      if (!ps.some((p) => p.best_move)) e.push('at least one position with a verified best_move required');
      break;
    }
    case 'MIDDLEGAME_EXERCISE': {
      const pillar = doc.pillar as string;
      if (!PILLARS.includes(pillar as never)) e.push(`pillar must be one of ${PILLARS.join(',')}`);
      if (!Number.isInteger(doc.difficulty_rating) || (doc.difficulty_rating as number) < 800 || (doc.difficulty_rating as number) > 2800) e.push('difficulty_rating int 800..2800 required');
      if (!isStr(doc.prompt)) e.push('prompt required');
      if (!isStr(doc.explanation)) e.push('explanation required');
      if (doc.eco_code !== undefined && !(isStr(doc.eco_code) && /^[A-E]\d\d$/.test(doc.eco_code))) e.push('eco_code must look like "B90"');
      if (ps.length !== 1) e.push('a middlegame exercise has exactly one position');
      if (ps[0] && !ps[0].best_move) e.push('exercise position needs best_move');
      if (pillar === 'ONLY_MOVE_GAUNTLET' && ps[0] && ps[0].only_move !== true) e.push('ONLY_MOVE_GAUNTLET requires only_move: true');
      if (pillar === 'BLIND_VISUALISATION' && ps[0] && (!ps[0].prelude || ps[0].prelude.length < 3 || ps[0].prelude.length > 12)) e.push('BLIND_VISUALISATION requires a prelude of 3..12 plies');
      if (pillar === 'CHAOS_IMBALANCE' && !isStr(doc.imbalance)) e.push('CHAOS_IMBALANCE requires imbalance label');
      if (pillar === 'PROPHYLAXIS' && (!isStr(doc.prophylaxis_prompt) || !isStr(doc.prophylaxis_answer))) e.push('PROPHYLAXIS requires prophylaxis_prompt and prophylaxis_answer');
      break;
    }
    case 'ENDGAME_LESSON': {
      if (doc.goal !== 'WIN' && doc.goal !== 'DRAW') e.push('goal must be WIN|DRAW');
      if (!isStr(doc.theme)) e.push('theme required');
      if (!isStr(doc.explanation)) e.push('explanation required');
      for (const p of ps) {
        if (!p.tablebase) {
          // Positions with more than 7 pieces (or castling rights) cannot be probed; they rely on the engine alone and
          // the app labels them "engine-verified", never "tablebase". Eligible positions must still carry a claim.
          let eligible = true;
          try { eligible = tablebaseEligible(p.fen); } catch { eligible = true; }
          if (eligible) e.push(`${p.id}: endgame positions need a tablebase claim`);
          else if (!p.eval_claim) e.push(`${p.id}: a position too large for the tablebase needs an eval_claim (engine-checked)`);
        } else if (doc.goal === 'WIN' && p.tablebase.expected !== 'WIN') e.push(`${p.id}: goal WIN needs tablebase.expected WIN`);
        else if (doc.goal === 'DRAW' && p.tablebase.expected !== 'DRAW') e.push(`${p.id}: goal DRAW needs tablebase.expected DRAW`);
        if (!p.best_move) e.push(`${p.id}: best_move required`);
        if (p.prelude) e.push(`${p.id}: endgame positions may not use a prelude`);
      }
      break;
    }
    case 'OPENING_BRIEFING': {
      if (!isStr(doc.opening_name)) e.push('opening_name required');
      if (!isStrArr(doc.eco_codes, 1) || !(doc.eco_codes as string[]).every((c) => ECO_RE.test(c))) e.push('eco_codes required');
      if (doc.player_side !== 'WHITE' && doc.player_side !== 'BLACK') e.push('player_side WHITE|BLACK required');
      const cb = doc.concept_briefing as Record<string, unknown> | undefined;
      if (!cb) e.push('concept_briefing required');
      else {
        for (const k of ['pawn_breaks', 'ideal_piece_squares', 'good_trades', 'bad_trades', 'opponent_threats']) if (!isStrArr(cb[k], 1)) e.push(`concept_briefing.${k} required (≥ 1)`);
        for (const k of ['king_safety', 'target_endgame']) if (!isStr(cb[k])) e.push(`concept_briefing.${k} required`);
      }
      if (!isStrArr(doc.structure_links)) e.push('structure_links[] required (may be empty)');
      if (!ps[0]?.origin_line) e.push('first position needs origin_line (moves from the start position)');
      break;
    }
    default:
      e.push(`unknown kind "${String(doc.kind)}"`);
  }
  return e;
}

// ------------------------------------------------------------------ engine helpers
interface MoveScore { ok: boolean; dW: number; cpMove: number; cpBest: number; rank: number | null; escalated?: boolean; baseDW?: number; depth: number; analysis: AnalysisResult }

async function scoreMove(an: Analyser, depth: number, fen: string, analysis: AnalysisResult, uci: string): Promise<MoveScore> {
  let pv1 = analysis.lines[0];
  if (!pv1) return { ok: false, dW: 100, cpMove: 0, cpBest: 0, rank: null, depth, analysis };
  let rank = analysis.lines.findIndex((l) => l.moves[0] === uci);
  if (rank < 0) {
    // Score the move inside one wider search of the SAME position and depth (consistent comparison);
    // only if it is not among the top 6 fall back to searching the position after the move.
    const wide = await an.analyse(fen, { depth, multiPv: 6 });
    const r = wide.lines.findIndex((l) => l.moves[0] === uci);
    if (r >= 0 && wide.lines[0]) { analysis = wide; pv1 = wide.lines[0]; rank = r; }
  }
  const cpBest = lineCp(pv1);
  let cpMove: number;
  if (rank >= 0) cpMove = lineCp(analysis.lines[rank]!);
  else {
    const after = playLine(fen, [uci]);
    const pos = positionFromFen(after.finalFen);
    if (pos.isCheckmate()) cpMove = MATE_CP;
    else if (pos.isStalemate() || pos.isInsufficientMaterial()) cpMove = 0;
    else {
      const a2 = await an.analyse(after.finalFen, { depth: Math.max(1, depth - 1), multiPv: 1 });
      cpMove = a2.lines[0] ? -lineCp(a2.lines[0]) : 0;
    }
  }
  const dW = Math.max(0, winProb(cpBest) - winProb(cpMove));
  return { ok: dW < NEAR_EQUAL_DW, dW: Math.round(dW * 100) / 100, cpMove, cpBest, rank: rank >= 0 ? rank + 1 : null, depth, analysis };
}

/**
 * scoreMove plus the tolerance band (C-2): when ΔW is within ±band of `threshold` the verdict is too close to call
 * at the base depth, so the position is re-searched at ctx.escalateDepth and the deeper result decides.
 */
async function scoreMoveBanded(an: Analyser, ctx: Ctx, fen: string, analysis: AnalysisResult, uci: string, threshold: number, label: string, note?: string[]): Promise<MoveScore> {
  const s = await scoreMove(an, ctx.depth, fen, analysis, uci);
  if (ctx.escalateDepth <= ctx.depth || Math.abs(s.dW - threshold) > ctx.toleranceBand) return s;
  const deep = await an.analyse(fen, { depth: ctx.escalateDepth, multiPv: 2 });
  ctx.depthSeen.push(deep.depth);
  const d = await scoreMove(an, ctx.escalateDepth, fen, deep, uci);
  ctx.escalations++;
  note?.push(`${label}: ΔW ${s.dW}% at depth ${ctx.depth} is within ±${ctx.toleranceBand} of ${threshold}% → re-verified at depth ${ctx.escalateDepth}: ΔW ${d.dW}%`);
  return { ...d, escalated: true, baseDW: s.dW };
}

/** Engine eval of a position from White's perspective (terminal positions handled without the engine). */
async function evalWhite(an: Analyser, depth: number, fen: string): Promise<{ cp: number; depth: number }> {
  const pos = positionFromFen(fen);
  const white = sideToMove(pos) === 'WHITE';
  if (pos.isCheckmate()) return { cp: white ? -MATE_CP : MATE_CP, depth: 0 };
  if (pos.isStalemate() || pos.isInsufficientMaterial()) return { cp: 0, depth: 0 };
  const a = await an.analyse(fen, { depth, multiPv: 1 });
  const cp = a.lines[0] ? lineCp(a.lines[0]) : 0;
  return { cp: white ? cp : -cp, depth: a.depth };
}

// ------------------------------------------------------------------ per-item verification
interface Ctx {
  depth: number;
  table: EvalWordingTable;
  tb: TablebaseProber;
  tbLock: { chain: Promise<unknown> };
  requireTablebase: boolean;
  requireSourceCheck: boolean;
  depthSeen: number[];
  escalateDepth: number;
  toleranceBand: number;
  escalations: number;
}

async function verifyItem(item: LoadedItem, an: Analyser, ctx: Ctx): Promise<ItemReport> {
  const doc = item.doc;
  const checks: ItemReport['checks'] = {
    schema: newCheck(), legality: newCheck(), engine: newCheck(), eval_wording: newCheck(),
    tablebase: newCheck(), licence: newCheck(), source_check: newCheck(),
  };
  const positions: PositionReport[] = [];
  const warnings: string[] = [];
  const rep: ItemReport = { id: doc.id, file: item.file, kind: String(doc.kind), hash: item.hash, status: 'FAIL', checks, positions, warnings };

  // schema
  const schemaErrors = checkSchema(doc);
  if (schemaErrors.length) schemaErrors.forEach((m) => fail(checks.schema, m)); else pass(checks.schema);

  // licence (rule 6)
  if (!isStr(doc.source)) fail(checks.licence, 'source missing');
  if (!isStr(doc.license)) fail(checks.licence, 'license missing');
  else if (!ALLOWED_LICENSES.includes(doc.license as never)) fail(checks.licence, `license "${doc.license}" not allowed (allowed: ${ALLOWED_LICENSES.join(', ')})`);
  if (checks.licence.status !== 'FAIL') pass(checks.licence, `${doc.license}; source: ${doc.source}`);

  // historical attribution flag
  const attributes = doc.license === 'PUBLIC-DOMAIN' || doc.game !== undefined || doc.players !== undefined;
  if (attributes && doc.needs_source_check !== true) fail(checks.source_check, 'item attributes a real game/player but needs_source_check is not true');
  else if (doc.needs_source_check === true) {
    if (isStr(doc.source_checked_by)) pass(checks.source_check, `source checked by ${doc.source_checked_by}`);
    else if (ctx.requireSourceCheck) fail(checks.source_check, 'needs_source_check: true and no source_checked_by (required in CI)');
    else warn(checks.source_check, 'needs_source_check: true — CI must cross-check moves against the source database');
  } else pass(checks.source_check, 'no historical attribution');

  if (schemaErrors.length && !Array.isArray(doc.positions)) { rep.status = 'FAIL'; return rep; }

  // verified SAN set for the prose guardrail
  const verifiedSan = new Set<string>();
  const claimedBands = new Set<string>();

  for (const p of doc.positions ?? []) {
    const pr: PositionReport = { id: p.id, fen: p.fen };
    positions.push(pr);
    const L = (m: string) => fail(checks.legality, `${p.id}: ${m}`);
    let start;
    try { start = positionFromFen(p.fen); } catch (e) { L((e as Error).message); continue; }
    if (sideToMove(start) !== p.side_to_move) L(`side_to_move ${p.side_to_move} disagrees with FEN (${sideToMove(start)} to move)`);

    if (p.origin_line) {
      const o = playLine(INITIAL_FEN, p.origin_line);
      if (!o.ok) L(`origin_line move ${o.error!.index + 1} "${o.error!.move}" illegal at ${o.error!.fen}`);
      else {
        o.steps.forEach((s) => verifiedSan.add(bareSan(s.san)));
        if (normalizeFen(o.finalFen) !== normalizeFen(p.fen)) L(`origin_line reaches ${normalizeFen(o.finalFen)}, not the stated FEN`);
      }
    }

    // prelude → analysed position
    let fen = p.fen;
    if (p.prelude) {
      const r = playLine(p.fen, p.prelude);
      if (!r.ok) { L(`prelude move ${r.error!.index + 1} "${r.error!.move}" illegal at ${r.error!.fen}`); continue; }
      r.steps.forEach((s) => verifiedSan.add(bareSan(s.san)));
      fen = r.finalFen;
      pr.analysed_fen = fen;
    }
    const heroSide = sideToMove(positionFromFen(fen));

    const one = (label: string, mv: string): string | null => {
      const r = playLine(fen, [mv]);
      if (!r.ok) { L(`${label} "${mv}" is illegal at ${fen}`); return null; }
      verifiedSan.add(bareSan(r.steps[0]!.san));
      return r.steps[0]!.uci;
    };
    const bestUci = p.best_move ? one('best_move', p.best_move) : null;
    const accepted = (p.accepted_moves ?? []).map((m) => ({ m, uci: one('accepted move', m) }));
    const wrong = (p.wrong_moves ?? []).map((m) => ({ m, uci: one('wrong move', m) }));
    let lineRes = p.line ? playLine(fen, p.line) : null;
    if (lineRes && !lineRes.ok) { L(`line move ${lineRes.error!.index + 1} "${lineRes.error!.move}" illegal at ${lineRes.error!.fen}`); lineRes = null; }
    lineRes?.steps.forEach((s) => verifiedSan.add(bareSan(s.san)));
    if (lineRes && bestUci && lineRes.steps[0]?.uci !== bestUci) L(`line[0] (${p.line![0]}) differs from best_move (${p.best_move})`);
    for (const alt of p.alternatives ?? []) {
      const r = playLine(fen, alt);
      if (!r.ok) L(`alternative ${JSON.stringify(alt)}: move ${r.error!.index + 1} "${r.error!.move}" illegal`);
      else r.steps.forEach((s) => verifiedSan.add(bareSan(s.san)));
    }
    if (checks.legality.status !== 'FAIL') pass(checks.legality);

    // chaos arena: imbalance must be real
    if (doc.kind === 'MIDDLEGAME_EXERCISE' && doc.pillar === 'CHAOS_IMBALANCE' && !hasPieceImbalance(positionFromFen(fen)))
      fail(checks.schema, `${p.id}: CHAOS_IMBALANCE position has no material imbalance of piece kinds`);

    if (p.eval_claim) claimedBands.add(p.eval_claim);
    if (p.eval_after_line) claimedBands.add(p.eval_after_line);
    if (p.tablebase) {
      const e = p.tablebase.expected;
      if (e === 'WIN') claimedBands.add(`${heroSide.toLowerCase()}_winning`);
      if (e === 'LOSS') claimedBands.add(`${heroSide === 'WHITE' ? 'black' : 'white'}_winning`);
    }

    // ---- engine checks (rule 2 & 3) — skipped for illegal content
    const posNow = positionFromFen(fen);
    const needsEngine = bestUci || accepted.length || wrong.length || p.eval_claim || p.eval_after_line || p.only_move || lineRes;
    if (needsEngine && checks.legality.status !== 'FAIL') {
      const E = (m: string) => fail(checks.engine, `${p.id}: ${m}`);
      const terminal = posNow.isEnd();
      if (terminal && (bestUci || p.only_move)) E('position is already terminal');
      const analysis = terminal ? null : await an.analyse(fen, { depth: ctx.depth, multiPv: 2 });
      if (analysis) {
        ctx.depthSeen.push(analysis.depth);
        const pv1 = analysis.lines[0], pv2 = analysis.lines[1];
        const sanOf = (uci: string) => playLine(fen, [uci]).steps[0]?.san ?? uci;
        pr.engine = {
          depth_reached: analysis.depth,
          pv1: pv1 ? { san: sanOf(pv1.moves[0]!), cp: lineCp(pv1) } : undefined,
          pv2: pv2 ? { san: sanOf(pv2.moves[0]!), cp: lineCp(pv2) } : undefined,
        };
        if (pv1) pr.engine.eval_cp_white = heroSide === 'WHITE' ? lineCp(pv1) : -lineCp(pv1);
        const esc: string[] = [];
        pr.engine.escalated = esc;
        if (bestUci) {
          const s = await scoreMoveBanded(an, ctx, fen, analysis, bestUci, NEAR_EQUAL_DW, 'best_move', esc);
          if (!s.ok) E(`best_move ${p.best_move} is not engine-approved: engine prefers ${pr.engine.pv1?.san} (${s.cpBest} cp) vs ${s.cpMove} cp, ΔW ${s.dW}% ≥ ${NEAR_EQUAL_DW}%`);
          else pass(checks.engine, `${p.id}: best_move ${p.best_move} ok (rank ${s.rank ?? '>2'}, ΔW ${s.dW}%)`);
        }
        for (const a of accepted) if (a.uci) {
          const s = await scoreMoveBanded(an, ctx, fen, analysis, a.uci, NEAR_EQUAL_DW, `accepted ${a.m}`, esc);
          if (!s.ok) E(`accepted move ${a.m} loses ΔW ${s.dW}% vs engine best ${pr.engine.pv1?.san}`);
        }
        for (const w of wrong) if (w.uci) {
          const s = await scoreMoveBanded(an, ctx, fen, analysis, w.uci, WRONG_MOVE_DW, `wrong ${w.m}`, esc);
          if (s.dW < WRONG_MOVE_DW) E(`"wrong" move ${w.m} only loses ΔW ${s.dW}% (< ${WRONG_MOVE_DW}%); the claim that it is a mistake is not supported`);
        }
        if (p.only_move) {
          // One consistent search decides rank, PV1, PV2 and the gap (the old code mixed a MultiPV-2 search with a
          // MultiPV-6 re-search, which could print "rank 1" next to "not engine PV1" — om-guard-g2).
          let om = analysis;
          if (bestUci && !om.lines.some((l) => l.moves[0] === bestUci)) om = await an.analyse(fen, { depth: ctx.depth, multiPv: 4 });
          const o1 = om.lines[0], o2 = om.lines[1];
          if (!o2) E('only_move: position has a single legal move (not a real exercise)');
          else {
            const gap = lineCp(o1!) - lineCp(o2);
            const omSan = (l: typeof o1) => (l ? playLine(fen, [l.moves[0]!]).steps[0]?.san ?? l.moves[0] : '?');
            if (bestUci !== o1!.moves[0]) E(`only_move: best_move ${p.best_move} is not engine PV1 (PV1 ${omSan(o1)} ${lineCp(o1!)} cp, PV2 ${omSan(o2)} ${lineCp(o2)} cp; MultiPV ${om.lines.length} search at depth ${om.depth})`);
            if (gap < ONLY_MOVE_GAP_CP) E(`only_move: gap PV1−PV2 = ${gap} cp < ${ONLY_MOVE_GAP_CP} cp (2nd best ${omSan(o2)})`);
            else pass(checks.engine, `${p.id}: only-move gap ${gap} cp`);
          }
        }
        esc.forEach((m) => warnings.push(`${p.id}: ${m}`));
      }
      // recommended line
      if (lineRes) {
        const mode = p.check_line_moves ?? 'hero';
        for (let i = 1; i < lineRes.steps.length; i++) {
          const st = lineRes.steps[i]!;
          if (mode === 'first' || (mode === 'hero' && st.mover !== heroSide)) continue;
          const a = await an.analyse(st.fenBefore, { depth: ctx.depth, multiPv: 2 });
          ctx.depthSeen.push(a.depth);
          const s = await scoreMoveBanded(an, ctx, st.fenBefore, a, st.uci, NEAR_EQUAL_DW, `line move ${i + 1} (${st.san})`, warnings);
          if (!s.ok) {
            const best = a.lines[0] ? playLine(st.fenBefore, [a.lines[0].moves[0]!]).steps[0]?.san : '?';
            E(`line move ${i + 1} (${st.san}) not engine-approved: engine prefers ${best}, ΔW ${s.dW}%`);
          }
        }
      }
      // evaluation wording (rule 3)
      const evalCheck = async (key: string, atFen: string, label: string) => {
        const band = ctx.table.bands[key];
        if (!band) { fail(checks.eval_wording, `${p.id}: ${label} "${key}" is not in eval_wording.json`); return; }
        const ev = await evalWhite(an, ctx.depth, atFen);
        if (!inBand(band, ev.cp)) fail(checks.eval_wording, `${p.id}: ${label} "${key}" (${band.min_cp ?? '-∞'}..${band.max_cp ?? '+∞'} cp) but engine says ${ev.cp} cp (White's view)`);
        else {
          pass(checks.eval_wording, `${p.id}: ${label} "${key}" ok at ${ev.cp} cp`);
          if (distanceToEdge(band, ev.cp) < ctx.table.borderline_margin_cp) warnings.push(`${p.id}: ${label} ${ev.cp} cp is within ${ctx.table.borderline_margin_cp} cp of a band edge — may flip at CI depth`);
        }
      };
      if (p.eval_claim) await evalCheck(p.eval_claim, fen, 'eval_claim');
      if (p.eval_after_line) {
        if (!lineRes) fail(checks.eval_wording, `${p.id}: eval_after_line needs a legal line`);
        else await evalCheck(p.eval_after_line, lineRes.finalFen, 'eval_after_line');
      }
    }

    // ---- tablebase (rule 4)
    let eligible = false;
    try { eligible = tablebaseEligible(fen); } catch { eligible = false; }
    if (p.tablebase) {
      if (!eligible) fail(checks.tablebase, `${p.id}: tablebase claim on a position with ${pieceCount(posNow)} pieces${hasCastlingRights(posNow) ? ' and castling rights' : ''} (must be ≤ 7, no castling)`);
      else {
        const run = ctx.tbLock.chain.then(() => ctx.tb.probe(fen));
        ctx.tbLock.chain = run.catch(() => undefined);
        const r = await run;
        if (r.status === 'SKIPPED_OFFLINE') {
          pr.tablebase = { status: 'SKIPPED_OFFLINE' };
          if (ctx.requireTablebase) fail(checks.tablebase, `${p.id}: tablebase unavailable (${r.reason}) and --require-tablebase is set`);
          else if (checks.tablebase.status !== 'FAIL') { checks.tablebase.status = 'SKIPPED_OFFLINE'; checks.tablebase.messages.push(`${p.id}: ${r.reason}`); }
        } else {
          const keep = resultPreservingMoves(r);
          pr.tablebase = { status: 'OK', category: r.category, wdl: r.wdl, dtz: r.dtz, best_moves: keep.map((m) => m.uci) };
          const want = expectedToWdl(p.tablebase.expected);
          if (r.wdl === null) fail(checks.tablebase, `${p.id}: tablebase category "${r.category}" is ambiguous (DTZ rounding / unknown) — choose a clearer position`);
          else if (r.wdl !== want) fail(checks.tablebase, `${p.id}: claimed ${p.tablebase.expected} but tablebase says ${r.category}`);
          else if (bestUci && !keep.some((m) => m.uci === bestUci)) fail(checks.tablebase, `${p.id}: best_move ${p.best_move} does not keep the ${p.tablebase.expected} (tablebase)`);
          else if (checks.tablebase.status !== 'FAIL' && checks.tablebase.status !== 'SKIPPED_OFFLINE') pass(checks.tablebase, `${p.id}: ${r.category} confirmed`);
          else checks.tablebase.messages.push(`${p.id}: ${r.category} confirmed`);
        }
      }
    } else if (eligible && doc.kind === 'ENDGAME_LESSON') {
      fail(checks.tablebase, `${p.id}: ≤ 7-piece endgame position without a tablebase claim`);
    }
  }

  // prose SAN guardrail (cf. §3.4 step 4)
  for (const { path, text } of proseStrings(doc)) {
    for (const m of text.matchAll(PROSE_SAN_RE)) {
      const tok = bareSan(m[0]);
      if (!verifiedSan.has(tok)) fail(checks.legality, `prose ${path}: move "${m[0]}" is not part of any verified line in this item`);
    }
  }
  // prose eval phrases must be backed by a verified claim
  const allText = proseStrings(doc).map((s) => s.text.toLowerCase()).join('\n');
  for (const [key, band] of Object.entries(ctx.table.bands)) {
    for (const ph of band.phrases) {
      if (allText.includes(ph.toLowerCase()) && !claimedBands.has(key))
        fail(checks.eval_wording, `prose says "${ph}" but no position in the item claims "${key}"`);
    }
  }

  const all = Object.values(checks);
  if (all.some((c) => c.status === 'FAIL')) rep.status = 'FAIL';
  else if (checks.tablebase.status === 'SKIPPED_OFFLINE') rep.status = 'PASS_PENDING_TABLEBASE';
  else rep.status = 'PASS';
  return rep;
}

// ------------------------------------------------------------------ template coverage (rule 5)
export async function defaultTemplateCoverage(contentDir: string, repoRoot: string, required: boolean): Promise<CheckResult> {
  const tdir = join(contentDir, 'templates');
  const files = existsSync(tdir) ? readdirSync(tdir).filter((f) => !f.startsWith('.')) : [];
  const soft = (msg: string): CheckResult => ({ status: required ? 'FAIL' : 'WARN', messages: [msg] });
  if (!files.length) return soft('content/templates is missing or empty (COACH workstream) — template coverage not checked');
  const hook = join(repoRoot, 'app/src/domain/coachTemplates.ts');
  if (!existsSync(hook)) return soft('app/src/domain/coachTemplates.ts not found — cannot run checkTemplateCoverage()');
  try {
    const { ensureTsResolveHook } = await import('./lib/engine.ts');
    ensureTsResolveHook();
    const mod = (await import(pathToFileURL(hook).href)) as {
      checkTemplateCoverage?: (dir: string) => unknown;
      templateCoverage?: (lib?: unknown) => Record<string, number[]>;
      loadLibrary?: (files: unknown[]) => unknown;
      LAYERS?: readonly number[];
    };
    if (typeof mod.checkTemplateCoverage === 'function') {
      const r = (await mod.checkTemplateCoverage(tdir)) as { ok: boolean; gaps?: string[] };
      return r.ok ? { status: 'PASS', messages: ['all motifs/laws have a template per layer'] }
        : { status: 'FAIL', messages: (r.gaps ?? ['coverage gaps reported']).map((g) => `template gap: ${g}`) };
    }
    if (typeof mod.templateCoverage !== 'function' || typeof mod.loadLibrary !== 'function')
      return soft('coachTemplates.ts exports neither checkTemplateCoverage(dir) nor templateCoverage()+loadLibrary()');
    // Build the library from the files actually present in content/templates (not a bundled copy).
    const { readFileSync } = await import('node:fs');
    const filesJson = files.filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(tdir, f), 'utf8')) as unknown);
    const cov = mod.templateCoverage(mod.loadLibrary(filesJson));
    const layers = mod.LAYERS ?? [1, 2, 3, 4];
    const gaps = Object.entries(cov).flatMap(([code, have]) => layers.filter((l) => !have.includes(l)).map((l) => `${code} has no layer-${l} template`));
    return gaps.length ? { status: 'FAIL', messages: gaps.map((g) => `template gap: ${g}`) }
      : { status: 'PASS', messages: [`${Object.keys(cov).length} motifs/laws × ${layers.length} layers covered (${filesJson.length} template files)`] };
  } catch (e) {
    return { status: 'FAIL', messages: [`template coverage hook threw: ${(e as Error).message}`] };
  }
}

// ------------------------------------------------------------------ orchestration
export async function verifyContent(opts: VerifyOptions): Promise<VerifyReport> {
  const log = opts.log ?? (() => {});
  const repoRoot = opts.repoRoot ?? REPO_ROOT;
  const { items: loaded, errors } = loadContent(opts.contentDir);
  const items = opts.only ? loaded.filter((i) => opts.only!.includes(i.doc.id)) : loaded;
  const table = loadEvalWording(opts.evalWordingPath ?? join(opts.contentDir, 'eval_wording.json'));
  const tb = createTablebaseProber(opts.http, { delayMs: opts.tablebaseDelayMs ?? 0, retryAfter429Ms: opts.tablebaseRetry429Ms });
  const ctx: Ctx = {
    depth: opts.depth, table, tb, tbLock: { chain: Promise.resolve() },
    requireTablebase: !!opts.requireTablebase, requireSourceCheck: !!opts.requireSourceCheck, depthSeen: [],
    escalateDepth: opts.escalateDepth ?? opts.depth + 6, toleranceBand: opts.toleranceBand ?? 0.5, escalations: 0,
  };
  if (!opts.analysers.length) throw new Error('verifyContent: at least one analyser required');
  // Determinism: clear the engine state before every search when the analyser supports it.
  const analysers: Analyser[] = opts.analysers.map((an) => (typeof an.newGame === 'function'
    ? { newGame: () => an.newGame!(), analyse: async (fen, limits) => { await an.newGame!(); return an.analyse(fen, limits); } }
    : an));
  const wordingHash = sha256Hex(JSON.stringify(table));
  const cacheStats = { item_hits: 0, item_misses: 0 };
  const keyOf = (it: LoadedItem) => verifyCacheKey({
    itemHash: it.hash, engineId: opts.engineId ?? opts.engineLabel ?? 'injected analyser', depth: opts.depth, escalateDepth: ctx.escalateDepth,
    toleranceBand: ctx.toleranceBand, wordingHash, requireSourceCheck: ctx.requireSourceCheck,
  });

  const reports: ItemReport[] = new Array(items.length);
  let next = 0;
  await Promise.all(analysers.map(async (an) => {
    while (next < items.length) {
      const idx = next++;
      const it = items[idx]!;
      const t0 = Date.now();
      try {
        const key = opts.itemCache ? keyOf(it) : null;
        const hit = key ? (opts.itemCache!.get(key) as ItemReport | undefined) : undefined;
        if (hit && hit.hash === it.hash && hit.status === 'PASS') {
          cacheStats.item_hits++;
          reports[idx] = JSON.parse(JSON.stringify(hit)) as ItemReport;
        } else {
          if (key) cacheStats.item_misses++;
          reports[idx] = await verifyItem(it, an, ctx);
          if (key && reports[idx]!.status === 'PASS') opts.itemCache!.set(key, JSON.parse(JSON.stringify(reports[idx])));
        }
      } catch (e) {
        const c = newCheck(); fail(c, `verifier crashed: ${(e as Error).stack ?? e}`);
        reports[idx] = { id: it.doc.id, file: it.file, kind: String(it.doc.kind), hash: it.hash, status: 'FAIL',
          checks: { schema: c, legality: newCheck(), engine: newCheck(), eval_wording: newCheck(), tablebase: newCheck(), licence: newCheck(), source_check: newCheck() },
          positions: [], warnings: [] };
      }
      log(`[${idx + 1}/${items.length}] ${reports[idx]!.status.padEnd(22)} ${it.doc.id} (${Date.now() - t0} ms)`);
    }
  }));

  // cross-references: opening briefings → structure playbooks
  const structureIds = new Set(items.filter((i) => i.doc.kind === 'STRUCTURE_PLAYBOOK').map((i) => i.doc.id));
  const allStructureIds = new Set(loaded.filter((i) => i.doc.kind === 'STRUCTURE_PLAYBOOK').map((i) => i.doc.id));
  for (const r of reports) {
    const doc = items.find((i) => i.doc.id === r.id)!.doc;
    if (doc.kind === 'OPENING_BRIEFING' || doc.kind === 'MIDDLEGAME_EXERCISE') {
      const links = [...((doc.structure_links as string[] | undefined) ?? [])];
      if (doc.kind === 'MIDDLEGAME_EXERCISE' && isStr(doc.structure_tag)) { /* free-form tag, not a link */ }
      for (const l of links) if (!allStructureIds.has(l) && !structureIds.has(l)) {
        fail(r.checks.schema, `structure_links: "${l}" is not a STRUCTURE_PLAYBOOK id`); r.status = 'FAIL';
      }
    }
  }

  const loadCheck: CheckResult = errors.length ? { status: 'FAIL', messages: errors } : { status: 'PASS', messages: [`${loaded.length} items loaded`] };
  const template_coverage = opts.templateCoverage ? await opts.templateCoverage() : await defaultTemplateCoverage(opts.contentDir, repoRoot, !!opts.requireTemplates);
  const passed = reports.filter((r) => r.status === 'PASS').length;
  const pending = reports.filter((r) => r.status === 'PASS_PENDING_TABLEBASE').length;
  const failed = reports.filter((r) => r.status === 'FAIL').length;
  const ok = failed === 0 && loadCheck.status !== 'FAIL' && template_coverage.status !== 'FAIL';
  return {
    tool: 'verify_content', version: 1, generated_at: new Date().toISOString(),
    depth_requested: opts.depth, depth_min_reached: ctx.depthSeen.length ? Math.min(...ctx.depthSeen) : null,
    engine: opts.engineLabel ?? 'injected analyser',
    tablebase_mode: opts.tablebaseMode ?? 'online',
    determinism: { engine_id: opts.engineId ?? opts.engineLabel ?? 'injected analyser', ucinewgame_per_search: true, escalate_depth: ctx.escalateDepth, tolerance_band_pct: ctx.toleranceBand },
    cache: opts.itemCache ? cacheStats : undefined,
    escalations: ctx.escalations,
    flags: { require_tablebase: !!opts.requireTablebase, require_templates: !!opts.requireTemplates, require_source_check: !!opts.requireSourceCheck },
    summary: { items: reports.length, passed, pending_tablebase: pending, failed, load_errors: errors.length },
    global_checks: { load: loadCheck, template_coverage },
    items: reports, ok,
  };
}

// ------------------------------------------------------------------ CLI
export function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1];
    if (v !== undefined && !v.startsWith('--')) { out[k] = v; i++; } else out[k] = true;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const contentDir = resolve(String(args.content ?? join(REPO_ROOT, 'content')));
  const depth = Number(args.depth ?? 24);
  const jobs = Math.max(1, Number(args.jobs ?? Math.min(2, cpus().length)));
  const reportPath = resolve(String(args.report ?? join(contentDir, 'verify_report.json')));
  const offline = args.offline === true;
  const engineId = engineFingerprint();
  const cacheDir = resolve(String(args['cache-dir'] ?? join(REPO_ROOT, 'tools/.cache')));
  const cache = args['no-cache'] ? null : new EngineCache(join(cacheDir, 'engine-cache.json'), engineId);
  const itemCache = args['no-cache'] ? undefined : new FileItemCache(join(cacheDir, 'verify-cache.json'));
  const engines = await Promise.all(Array.from({ length: jobs }, () => loadNodeEngine()));
  const t0 = Date.now();
  let report: VerifyReport;
  try {
    report = await verifyContent({
      contentDir, depth, analysers: engines.map((e) => cachedAnalyser(e, cache)),
      engineLabel: 'stockfish.js 19 lite-single (app/src/engine/nodeEngine.ts)',
      engineId, itemCache,
      escalateDepth: args['escalate-depth'] !== undefined ? Number(args['escalate-depth']) : undefined,
      toleranceBand: args.tolerance !== undefined ? Number(args.tolerance) : undefined,
      http: offline ? offlineHttpClient : createFetchHttpClient(8000),
      tablebaseMode: offline ? 'offline' : 'online',
      requireTablebase: args['require-tablebase'] === true,
      requireTemplates: args['require-templates'] === true,
      requireSourceCheck: args['require-source-check'] === true,
      tablebaseDelayMs: Number(args['tablebase-delay'] ?? 300),
      only: typeof args.only === 'string' ? args.only.split(',') : undefined,
      log: (m) => console.log(m),
    });
  } finally {
    cache?.save();
    await Promise.all(engines.map((e) => e.quit()));
  }
  itemCache?.save();
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  for (const r of report.items.filter((x) => x.status === 'FAIL')) {
    console.log(`\nFAIL ${r.id} (${r.file})`);
    for (const [k, c] of Object.entries(r.checks)) if (c.status === 'FAIL') c.messages.forEach((m) => console.log(`  [${k}] ${m}`));
  }
  const g = report.global_checks;
  if (g.load.status === 'FAIL') console.log(`\nLOAD ERRORS:\n  ${g.load.messages.join('\n  ')}`);
  console.log(`\ntemplate coverage: ${g.template_coverage.status} — ${g.template_coverage.messages.join('; ')}`);
  const s = report.summary;
  if (report.cache) console.log(`item cache: ${report.cache.item_hits} hit(s), ${report.cache.item_misses} miss(es); tolerance-band escalations: ${report.escalations}`);
  console.log(`verify_content: depth ${depth} (min reached ${report.depth_min_reached}), ${s.items} items: ${s.passed} PASS, ${s.pending_tablebase} PASS_PENDING_TABLEBASE, ${s.failed} FAIL; tablebase ${report.tablebase_mode}; ${Math.round((Date.now() - t0) / 1000)} s`);
  console.log(`report: ${reportPath}`);
  process.exit(report.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => { console.error(e); process.exit(2); });
}
