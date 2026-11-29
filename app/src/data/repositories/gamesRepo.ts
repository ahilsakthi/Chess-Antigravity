import type { Db } from '../../shared/platform';
import { TIME_CONTROL_STAGE_PRESETS } from '../../shared/types';
import type { ClockState, Color, EngineImpl, EngineProfile, GameSource, TimeControl, TimeControlStage } from '../../shared/types';
import { numOrNull, parseJsonOrNull, strOrNull, toJson } from './json';

export type GameStatus = 'ACTIVE' | 'COMPLETED' | 'ABORTED_SYSTEM';
export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*';

export interface GameRecord {
  id: string;
  source: GameSource;
  externalId: string | null;
  engineProfile: EngineProfile | null;
  engineImpl: EngineImpl | null;
  engineStrengthCap: number | null;
  playerColor: Color;
  opponentName: string;
  opponentRating: number | null;
  playerRatingAtStart: number | null;
  timeControl: TimeControl;
  startingFen: string;
  currentFen: string;
  clock: ClockState;
  halfmoveClock: number;
  status: GameStatus;
  result: GameResult;
  terminationReason: string | null;
  ecoCode: string | null;
  openingName: string | null;
  repertoireExitPly: number | null;
  repertoireExitBy: 'PLAYER' | 'OPPONENT' | 'NONE' | null;
  pgnFull: string | null;
  openingAcpl: number | null;
  middlegameAcpl: number | null;
  endgameAcpl: number | null;
  middlegameBlunders: number | null;
  evalAtMove15: number | null;
  clockReservePctMove15: number | null;
  resistanceMetrics: unknown | null;
  analysisStatus: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  startedAt: string;
  completedAt: string | null;
}

export interface NewGame {
  id: string;
  source: GameSource;
  engineProfile: EngineProfile | null;
  engineImpl?: EngineImpl | null;
  engineStrengthCap?: number | null;
  playerColor: Color;
  opponentName: string;
  opponentRating?: number | null;
  playerRatingAtStart?: number | null;
  timeControl: TimeControl;
  startingFen: string;
  clock: ClockState;
  halfmoveClock: number;
  startedAt: string;
}

export interface LiveStateUpdate {
  currentFen: string;
  whiteMs: number;
  blackMs: number;
  runningSince: string | null;
  halfmoveClock: number;
  engineImpl?: EngineImpl | null;
}

export interface CompletionUpdate {
  /** "*" only for a BRIDGE game ended at its move cap (migration 003); every other completion carries a real result. */
  result: GameResult;
  terminationReason: string;
  completedAt: string;
  pgnFull: string | null;
  whiteMs: number;
  blackMs: number;
}

type Row = Record<string, unknown>;

// ---- multi-period time controls (the schema stores only time_control_preset) ------------------------------------
const STAGE_SEP = '|stages:';

/** Stages encoded in a stored preset: a registered preset name, or "<label>|stages:40:1800,60:900". */
export function stagesFromPreset(preset: string | null | undefined): TimeControlStage[] | undefined {
  if (!preset) return undefined;
  const reg = TIME_CONTROL_STAGE_PRESETS[preset];
  if (reg) return reg.map((x) => ({ ...x }));
  const i = preset.indexOf(STAGE_SEP);
  if (i < 0) return undefined;
  const out: TimeControlStage[] = [];
  for (const part of preset.slice(i + STAGE_SEP.length).split(',')) {
    const [a, b] = part.split(':').map(Number);
    if (Number.isInteger(a) && a! > 0 && Number.isFinite(b) && b! > 0) out.push({ afterMove: a!, addSec: b! });
  }
  return out.length ? out : undefined;
}

/** Effective stages of a time control: explicit `stages`, else the registered preset's. */
export function resolveStages(tc: TimeControl): TimeControlStage[] {
  return (tc.stages ?? stagesFromPreset(tc.preset) ?? []).map((x) => ({ ...x }));
}

/** Preset string to store so that stages survive a round trip through the DB. */
export function presetForStorage(tc: TimeControl): string | null {
  const stages = tc.stages;
  if (!stages || stages.length === 0) return tc.preset ?? null;
  const fromPreset = stagesFromPreset(tc.preset);
  const same = fromPreset && fromPreset.length === stages.length && fromPreset.every((x, i) => x.afterMove === stages[i]!.afterMove && x.addSec === stages[i]!.addSec);
  if (same) return tc.preset!;
  const label = (tc.preset ?? `${tc.initialSec}+${tc.incrementSec}`).split(STAGE_SEP)[0];
  return `${label}${STAGE_SEP}${stages.map((x) => `${x.afterMove}:${x.addSec}`).join(',')}`;
}

export function mapGameRow(r: Row): GameRecord {
  return {
    id: String(r.id),
    source: r.source as GameSource,
    externalId: strOrNull(r.external_id),
    engineProfile: (r.engine_profile ?? null) as EngineProfile | null,
    engineImpl: (r.engine_impl ?? null) as EngineImpl | null,
    engineStrengthCap: numOrNull(r.engine_strength_cap),
    playerColor: r.player_color as Color,
    opponentName: String(r.opponent_name),
    opponentRating: numOrNull(r.opponent_rating),
    playerRatingAtStart: numOrNull(r.player_rating_at_start),
    timeControl: ((): TimeControl => {
      const preset = r.time_control_preset != null ? String(r.time_control_preset) : undefined;
      const stages = stagesFromPreset(preset);
      return {
        initialSec: Number(r.time_control_initial_sec),
        incrementSec: Number(r.time_control_increment_sec),
        ...(preset !== undefined ? { preset } : {}),
        ...(stages ? { stages } : {}),
      };
    })(),
    startingFen: String(r.starting_fen),
    currentFen: String(r.current_fen),
    clock: {
      whiteMs: Number(r.white_clock_ms),
      blackMs: Number(r.black_clock_ms),
      incrementMs: Number(r.time_control_increment_sec) * 1000,
      runningSince: strOrNull(r.clock_running_since),
    },
    halfmoveClock: Number(r.halfmove_clock),
    status: r.status as GameStatus,
    result: r.result as GameResult,
    terminationReason: strOrNull(r.termination_reason),
    ecoCode: strOrNull(r.eco_code),
    openingName: strOrNull(r.opening_name),
    repertoireExitPly: numOrNull(r.repertoire_exit_ply),
    repertoireExitBy: (r.repertoire_exit_by ?? null) as GameRecord['repertoireExitBy'],
    pgnFull: strOrNull(r.pgn_full),
    openingAcpl: numOrNull(r.opening_acpl),
    middlegameAcpl: numOrNull(r.middlegame_acpl),
    endgameAcpl: numOrNull(r.endgame_acpl),
    middlegameBlunders: numOrNull(r.middlegame_blunders),
    evalAtMove15: numOrNull(r.eval_at_move_15),
    clockReservePctMove15: numOrNull(r.clock_reserve_pct_move_15),
    resistanceMetrics: parseJsonOrNull(r.resistance_metrics),
    analysisStatus: r.analysis_status as GameRecord['analysisStatus'],
    startedAt: String(r.started_at),
    completedAt: strOrNull(r.completed_at),
  };
}

export class GamesRepo {
  constructor(private readonly db: Db) {}

  async insert(g: NewGame): Promise<void> {
    await this.db.run(
      `INSERT INTO games (id, source, engine_profile, engine_impl, engine_strength_cap, player_color, opponent_name,
         opponent_rating, player_rating_at_start, time_control_initial_sec, time_control_increment_sec, time_control_preset,
         starting_fen, current_fen, white_clock_ms, black_clock_ms, clock_running_since, halfmove_clock, status, result, started_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'ACTIVE', '*', ?)`,
      [g.id, g.source, g.engineProfile, g.engineImpl ?? null, g.engineStrengthCap ?? null, g.playerColor, g.opponentName,
        g.opponentRating ?? null, g.playerRatingAtStart ?? null, g.timeControl.initialSec, g.timeControl.incrementSec,
        presetForStorage(g.timeControl), g.startingFen, g.startingFen, g.clock.whiteMs, g.clock.blackMs, g.clock.runningSince,
        g.halfmoveClock, g.startedAt],
    );
  }

  async getById(id: string): Promise<GameRecord | null> {
    const r = await this.db.get<Row>('SELECT * FROM games WHERE id = ?', [id]);
    return r ? mapGameRow(r) : null;
  }

  async getActive(): Promise<GameRecord | null> {
    const r = await this.db.get<Row>("SELECT * FROM games WHERE status = 'ACTIVE'");
    return r ? mapGameRow(r) : null;
  }

  async listRecent(limit = 50): Promise<GameRecord[]> {
    const rows = await this.db.all<Row>('SELECT * FROM games ORDER BY started_at DESC LIMIT ?', [limit]);
    return rows.map(mapGameRow);
  }

  async updateLiveState(id: string, u: LiveStateUpdate): Promise<void> {
    await this.db.run(
      `UPDATE games SET current_fen = ?, white_clock_ms = ?, black_clock_ms = ?, clock_running_since = ?, halfmove_clock = ?,
         engine_impl = COALESCE(?, engine_impl) WHERE id = ? AND status = 'ACTIVE'`,
      [u.currentFen, u.whiteMs, u.blackMs, u.runningSince, u.halfmoveClock, u.engineImpl ?? null, id],
    );
  }

  async updateClock(id: string, whiteMs: number, blackMs: number, runningSince: string | null): Promise<void> {
    await this.db.run(
      "UPDATE games SET white_clock_ms = ?, black_clock_ms = ?, clock_running_since = ? WHERE id = ? AND status = 'ACTIVE'",
      [whiteMs, blackMs, runningSince, id],
    );
  }

  async complete(id: string, c: CompletionUpdate): Promise<void> {
    await this.db.run(
      `UPDATE games SET status = 'COMPLETED', result = ?, termination_reason = ?, completed_at = ?, pgn_full = ?,
         white_clock_ms = ?, black_clock_ms = ?, clock_running_since = NULL WHERE id = ? AND status = 'ACTIVE'`,
      [c.result, c.terminationReason, c.completedAt, c.pgnFull, c.whiteMs, c.blackMs, id],
    );
  }

  async setAnalysisStatus(id: string, status: GameRecord['analysisStatus']): Promise<void> {
    await this.db.run('UPDATE games SET analysis_status = ? WHERE id = ?', [status, id]);
  }

  /** Post-game summary columns written by the analysis pipeline (eval_at_move_15 in PAWNS, player's view). */
  async setAnalysisSummary(id: string, s: {
    openingAcpl: number | null; middlegameAcpl: number | null; endgameAcpl: number | null; middlegameBlunders: number | null;
    evalAtMove15: number | null; clockReservePctMove15: number | null;
  }): Promise<void> {
    await this.db.run(
      `UPDATE games SET opening_acpl = ?, middlegame_acpl = ?, endgame_acpl = ?, middlegame_blunders = ?, eval_at_move_15 = ?,
         clock_reserve_pct_move_15 = ? WHERE id = ?`,
      [s.openingAcpl, s.middlegameAcpl, s.endgameAcpl, s.middlegameBlunders, s.evalAtMove15, s.clockReservePctMove15, id]);
  }

  async setResistanceMetrics(id: string, metrics: unknown): Promise<void> {
    await this.db.run('UPDATE games SET resistance_metrics = ? WHERE id = ?', [toJson(metrics), id]);
  }
}
