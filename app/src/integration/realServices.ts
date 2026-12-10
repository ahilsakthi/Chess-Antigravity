// Real AppServices: composes the on-device modules (DATA, ENGINE, COACH, TRAINING, LICHESS) behind the UI contract
// (app/src/ui/services.ts). Capacitor-free: every platform capability is injected (see nativeBootstrap.ts for the
// Android wiring, app/tests/integration for the sql.js + Node-engine wiring). Where a UI method has no real backend yet
// it throws NotImplementedError with a clear message — it never returns fake data.
import { parseSan } from 'chessops/san';
import { makeUci } from 'chessops/util';
import type { Connectivity, Db, HttpClient, IdSource, NdjsonStreamClient, SecretStore, TimeSource } from '../shared/platform';
import { cryptoIds, systemTime } from '../shared/platform';
import { OAUTH_REDIRECT_URI } from '../shared/oauthRedirect';
import type { AnalysisProvider, AutomaticEnd, ClaimableDraw } from '../shared/ports';
import { MODE_TO_SOURCE, TOURNAMENT_MODES } from '../shared/types';
import type { DeviceBudgets, EngineProfile, GameMode, GameSource, PvLine } from '../shared/types';
import { GamesRepo, type GameRecord } from '../data/repositories/gamesRepo';
import { MovesRepo } from '../data/repositories/movesRepo';
import { AutopsiesRepo } from '../data/repositories/autopsiesRepo';
import { PlayerProfileRepo } from '../data/repositories/playerProfileRepo';
import { evaluateDrawState } from '../domain/drawRules';
import { positionFromFen, structuralFlags } from '../domain/featureExtractor';
import { renderRootCauseChain, type MoveRecord as RootMove } from '../domain/rootCause';
import * as cal from '../domain/calibration';
import type { EngineBridge } from '../engine/engineBridge';
import { Orchestrator } from '../engine/orchestrator';
import { runBenchmark, type BenchmarkOptions } from '../engine/benchmark';
import { GameService as CoreGameService, type CommitMoveResult as CoreCommitResult } from '../services/gameService';
import { BackupError, BackupService as CoreBackupService } from '../services/backup';
import { CoachService as CoreCoachService } from '../services/coachService';
import { TrainingServices as CoreTraining } from '../services/trainingServices';
import { AnalysisPipeline, DEFAULT_ANALYSIS_BUDGET } from '../services/analysisPipeline';
import {
  BotBridge, importPgn as importOtbPgn, exportGamePgn, LichessCloudEval, LichessExplorer, LichessGamesSync, LichessOAuth, LichessQueue, LichessStudies, LichessTablebase,
  LiveGameAnalysisBlockedError, StudySyncConflictError, assertNoAnalysisForLiveHumanGames, fetchNowPlaying, fetchUserGamesPgn, hasOngoingLichessGame, LichessHttpError,
  type BotGameSession, type BotGameState, type LichessGameJson, type Scheduler, type SyncState,
} from '../lichess';
import type {
  AppServices, AppSettings, PgnImportSummary, BotGameView, CoachingPause, CreateGameOptions, GameResult, GameSummary, InterruptionReason, LichessStatus, LiveGameView,
  ReviewView, RootCauseLink, SandboxLine, StudySyncView,
} from '../ui/services';
import { attachOpeningBriefings, seedContent as seedShippedContent } from '../data/seedContent';
import { ensureDefaultArsenals } from '../domain/srsScheduler';
import { recordSparringMetrics } from '../domain/endgames';
import { lineTestBookMove, lineTestFor, recordLineTest } from '../domain/openingsLab';
import { uciLineToSan } from '../domain/featureExtractor';
import { playUci } from '../domain/drawRules';
import { createRealTraining, createRealPlans, createRealAnalytics } from './realTraining';
import { listTrapAlerts, modelGamesForNode } from '../domain/trapAlerts';
import { createBackgroundJobs, JobCancelledError, type JobNotifier } from './backgroundJobs';
import { NoveltyJobs } from './noveltyJobs';
import { importBundledPuzzlePack, type PackSource, type PuzzlePackStatus } from '../data/puzzlePack';
import { planReminders } from '../platform/reminderPlan';
import type { ReminderScheduler } from '../platform/reminders';
import type { ExportResult } from '../platform/backupShare';
import { checkForUpdate, shouldBlockForUpdate, type AppUpdater, type UpdateCheckResult } from '../platform/appUpdate';
import type { AppUpdatePhase, AppUpdateService } from '../ui/services';
import type { Day30Pending, MaintenanceReport } from '../services/trainingServices';
import type { KpiId } from '../domain/readinessEngine';

export class NotImplementedError extends Error {
  readonly code = 'NOT_IMPLEMENTED';
  constructor(method: string, reason: string) {
    super(`${method} is not available yet: ${reason}`);
    this.name = 'NotImplementedError';
  }
}

/** Every AppServices method that deliberately throws NotImplementedError (kept in sync with the code; tested). */
export const NOT_IMPLEMENTED_METHODS = [] as const;

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const STUDY_MESSAGE: Record<SyncState, string> = {
  IN_SYNC: 'Your arsenal and the Lichess study match.',
  LOCAL_AHEAD: 'You changed the arsenal since the last sync: push it to the study.',
  REMOTE_AHEAD: 'The study changed on Lichess: pull it into your arsenal.',
  CONFLICT: 'Both the arsenal and the study changed. Choose which to keep: push (keep mine) or pull (merge the Lichess lines).',
};

export interface LifecycleWatcher { (cb: { onPause(): Promise<void>; onResume(): Promise<void>; onError?(e: unknown): void }): () => void; }

export interface RealServicesDeps {
  db: Db;
  secrets: SecretStore & { clearAll?(): Promise<void> };
  http: HttpClient;
  connectivity: Connectivity;
  /** Native Stockfish with WASM fallback (EngineBridge). */
  engine: EngineBridge;
  /** True when a native engine factory was configured (WASM in use ⇒ fallback banner). */
  nativeEngineConfigured?: boolean;
  /** Opens backup bytes as a temporary Db (sql.js). */
  openBytes: (bytes: Uint8Array) => Promise<Db>;
  time?: TimeSource;
  ids?: IdSource;
  /** setInterval/clearInterval for the 5 s live-game heartbeat. */
  timers?: { setInterval(fn: () => void, ms: number): unknown; clearInterval(h: unknown): void };
  heartbeatMs?: number;
  /** Lichess queue scheduler (tests). */
  scheduler?: Scheduler;
  watchLifecycle?: LifecycleWatcher;
  /** Android in-app updater (BRD D-26). Absent off-device: the update screen then never appears. */
  updater?: AppUpdater;
  /** Background Lichess import hand-off (platform/syncStaging.drainStagedGames). */
  drainStagedGames?: (ingest: (line: string) => Promise<void>) => Promise<unknown>;
  resetBackgroundSync?: () => Promise<void>;
  /**
   * Foreground-service progress notification for long jobs (analysis, Novelty Lab). With the optional members, the
   * notification permission is requested before the first start and the Cancel / timeout callbacks abort the job (H-5).
   */
  notifier?: JobNotifier;
  /** OAuth: open the authorize URL outside the app and resolve with the redirect URL handed back by Android. */
  oauthRedirect?: { redirectUri: string; openAndWait(url: string): Promise<string> };
  lichessClientId?: string;
  /** Seeds shipped content on start-up, after restore and after deleteAllData. Default: data/seedContent (generated bundle). */
  seedContent?: (db: Db) => Promise<unknown>;
  /** Long-lived NDJSON streams for the Board API (bot sparring). Without it bot sparring reports itself unavailable. */
  stream?: NdjsonStreamClient;
  benchmarkOptions?: Omit<BenchmarkOptions, 'time'>;
  /** Kick off background analysis of pending games at start-up (default true). */
  analyseOnStart?: boolean;
  /** Tests that build their own repertoire set this false; a real install always seeds the eight default opening sets. */
  seedDefaultSets?: boolean;
  /** Where the bundled puzzle pack is read from (C-3). Omitted ⇒ no first-run import. */
  puzzlePack?: { source: PackSource; batchRows?: number; yieldMs?: number; startDelayMs?: number };
  /** Local notifications for tournament / weekly-backup reminders (H-10). Omitted ⇒ no reminders. */
  reminders?: ReminderScheduler;
  /** Saves / shares a file through the native layer (platform/backupShare.exportFile). Omitted ⇒ file exports report failure. */
  exportFile?: (bytes: Uint8Array, fileName: string, opts?: { via?: 'saveAs' | 'share'; mimeType?: string }) => Promise<ExportResult>;
  /** Closes every native Lichess stream (platform/closeAllLichessStreams); called from dispose(). */
  closeStreams?: () => void | Promise<void>;
  /** Backoff / timers for bot-stream reconnects (tests). */
  botReconnectBackoffMs?: readonly number[];
  /** Run monthly re-calibration + Day-30 proposals at start-up (default true). */
  maintenanceOnStart?: boolean;
}

/** State of the first-run puzzle-pack import (UI can show "Preparing puzzles… 40%"). */
export interface PuzzlePackProgress { status: 'IDLE' | 'IMPORTING' | PuzzlePackStatus | 'FAILED'; imported: number; total: number; error?: string }
/** Result of a native file hand-off. `ok` is true only when Android confirmed the save / share (C-1). */
export type FileExportOutcome = ExportResult & { fileName: string };
/** Context that makes a review position "derived from the reviewed game" (M-2). `fromPly` 0 = start position. */
export interface ReviewAnalysisContext { gameId: string; fromPly: number; variation?: string[] }

/**
 * Members the real services expose on top of the AppServices contract (also reachable via the same names on
 * `handle.services` at runtime). The UI contract (app/src/ui/services.ts) must declare them before screens use them.
 */
export interface NativeServiceExtras {
  files: RealServicesHandle['files'];
  puzzlePack: RealServicesHandle['puzzlePack'];
  syncReminders: RealServicesHandle['syncReminders'];
}

export interface RealServicesHandle {
  services: AppServices & NativeServiceExtras;
  core: {
    games: CoreGameService; coach: CoreCoachService; training: CoreTraining; pipeline: AnalysisPipeline; backup: CoreBackupService;
    lichessQueue: LichessQueue; gamesSync: LichessGamesSync;
  };
  /**
   * Methods the real services already implement beyond the current AppServices contract; the UI contract in
   * app/src/ui/services.ts needs these additions before screens can call them (see the integration hand-off).
   */
  extras: {
    analytics: { day30Proposals(): Promise<Day30Pending | null>; acceptDay30(o?: { acceptedIds?: KpiId[]; targetOverrides?: Partial<Record<KpiId, number>> }): Promise<string[]>; maintenance(): Promise<MaintenanceReport> };
    novelty: { start(ecoRoot: string): Promise<import('./noveltyJobs').NoveltyJobStatus>; status(): import('./noveltyJobs').NoveltyJobStatus; cancel(): void };
    gameService: { analysePosition(fen: string, ctx?: ReviewAnalysisContext): Promise<PvLine[]> };
    backup: { deleteAllData(opts?: { resignActiveGame?: boolean }): Promise<void> };
  };
  /** Native file exports that report a REAL success/failure (C-1). Backup + reports go through exportFile only. */
  files: {
    exportBackup(): Promise<FileExportOutcome>;
    exportSelfReport(format: 'pdf' | 'md'): Promise<FileExportOutcome>;
    exportExplanationReports(): Promise<FileExportOutcome & { count: number }>;
    exportGamePgn(gameId: string): Promise<FileExportOutcome>;
  };
  /** First-run puzzle import progress (C-3). */
  puzzlePack: { progress(): PuzzlePackProgress; subscribe(cb: (p: PuzzlePackProgress) => void): () => void };
  /** Re-plans local reminders; `askPermission` only from a player action. */
  syncReminders(askPermission?: boolean): Promise<void>;
  /** Resolves when background work started by the services (analysis, staged imports) is idle. */
  idle(): Promise<void>;
  dispose(): void;
}

const AUTOMATIC: readonly string[] = ['CHECKMATE', 'STALEMATE', 'INSUFFICIENT_MATERIAL', 'SEVENTY_FIVE_MOVE', 'FIVEFOLD'];
const SOURCE_TO_MODE = new Map<GameSource, GameMode>((Object.entries(MODE_TO_SOURCE) as Array<[GameMode, GameSource]>).map(([m, s]) => [s, m]));
const PROFILE_NAME: Record<EngineProfile, string> = {
  LADDER_SPARRING_HUMANLIKE: 'Sparring', LADDER_CLUB_PLUS: 'Club+', LADDER_MASTER: 'Master', LADDER_HARD_APEX: 'Hard (Apex)',
  BOA: 'Boa', PRACTICAL_NIGHTMARE: 'Practical Nightmare', LICHESS_BOT: 'Lichess bot', HUMAN_OPPONENT: 'Opponent',
};

function validBudgets(b: Partial<DeviceBudgets> | undefined): DeviceBudgets | undefined {
  return b && b.perMode && b.measuredAt ? (b as DeviceBudgets) : undefined;
}

export async function createRealServices(deps: RealServicesDeps): Promise<RealServicesHandle> {
  const { db, engine } = deps;
  const time = deps.time ?? systemTime;
  const ids = deps.ids ?? cryptoIds;
  const gamesRepo = new GamesRepo(db);
  const movesRepo = new MovesRepo(db);
  const autopsiesRepo = new AutopsiesRepo(db);
  const profileRepo = new PlayerProfileRepo(db);
  await cal.ensureProfile(db, time);
  // Shipped, build-verified content (FR-MID-08): idempotent, so this is cheap after the first launch.
  const seed = deps.seedContent ?? ((d: Db) => seedShippedContent(d, { time }));
  // FR-OPEN-01: the eight default opening sets, with lines, on a fresh install. Idempotent, so it never touches a set the
  // player already has. Runs after the content seed because the opening briefings are attached from it below.
  const seedArsenals = async (d: Db) => {
    if (deps.seedDefaultSets === false) return;
    try { await ensureDefaultArsenals(d, ids, time); } catch { /* the Openings screen still works with whatever exists */ }
    try { await attachOpeningBriefings(d); } catch { /* briefings are a nicety, never a start-up failure */ }
  };
  const seedEverything = async (d: Db) => { await seed(d); await seedArsenals(d); };
  try { await seedEverything(db); } catch { /* content stays empty; training screens show "no exercises" rather than failing start-up */ }

  // ---------------------------------------------------------------- Lichess (single global queue)
  const queue = new LichessQueue({ http: deps.http, connectivity: deps.connectivity, time, ...(deps.scheduler ? { scheduler: deps.scheduler } : {}) });
  const oauthConfig = { clientId: deps.lichessClientId ?? 'grandmaster-forge', redirectUri: deps.oauthRedirect?.redirectUri ?? OAUTH_REDIRECT_URI, botBridge: false };
  const oauth = new LichessOAuth({ queue, secrets: deps.secrets, db, time, config: oauthConfig });
  const getToken = () => oauth.getToken();
  const explorer = new LichessExplorer({ queue, db, getToken, time });
  const tablebase = new LichessTablebase({ queue, db, time, ...(deps.scheduler ? { scheduler: deps.scheduler } : {}) });
  const cloud = new LichessCloudEval({ queue, db, time });
  const gamesSync = new LichessGamesSync({ queue, db, getToken, time, ids });
  const studies = new LichessStudies({ queue, db, getToken, time, ids });

  // ---------------------------------------------------------------- engine + budgets
  let budgets = validBudgets((await profileRepo.get())?.deviceBudgets);
  const buildOrchestrator = async () => new Orchestrator({
    engine, explorer, tablebase, ...(budgets ? { budgets } : {}), config: { playerRating: await cal.currentRating(db) },
  });
  let orchestrator = await buildOrchestrator();
  const refreshOrchestrator = async () => { orchestrator = await buildOrchestrator(); };
  const analysisLimits = () => budgets?.perMode.ANALYSIS ?? DEFAULT_ANALYSIS_BUDGET;

  const coach = new CoreCoachService({ analysis: engine, db, ids, depth: budgets?.perMode.COACH_LIVE?.depth ?? 16, tablebase });
  const training = new CoreTraining({ db, time, ids, explorer, analysis: engine });
  try { await training.readiness.seedDefaults(); } catch { /* KPI defaults are best-effort */ }

  // ---------------------------------------------------------------- background work tracking
  const pending = new Set<Promise<unknown>>();
  const track = <T>(p: Promise<T>): Promise<T> => {
    const q = p.catch(() => undefined);
    pending.add(q);
    void q.finally(() => pending.delete(q));
    return p;
  };

  // Background jobs: progress notification + permission (H-5) + Cancel / Android-timeout abort.
  const bg = createBackgroundJobs(deps.notifier ?? null);
  // The pipeline has no abort switch of its own, so the engine and cloud-eval ports it receives refuse to start another
  // position once the job is aborted. It then marks the game FAILED; abortedAnalysisToPending() puts those games back to
  // PENDING so the next start (or the next sync) resumes them instead of leaving them failed.
  const guardedAnalysis: AnalysisProvider = { analyse: async (fen, limits) => { bg.guard(); return engine.analyse(fen, limits); } };
  const guardedCloud = { evaluate: async (fen: string, o?: { multiPv?: number }) => { bg.guard(); return cloud.evaluate(fen, o); } };
  const pipeline = new AnalysisPipeline({
    db, analysis: guardedAnalysis, coach, journal: training.journal, debrief: training.openings, time, ids,
    budget: analysisLimits, cloud: guardedCloud, isOnline: () => deps.connectivity.isOnline(), tablebase,
    progress: ({ done, total }) => bg.update({ progress: done, total, text: 'Analysing your game' }),
  });
  const abortedAnalysisToPending = async (sinceIso: string) => {
    await db.run(
      `UPDATE games SET analysis_status = 'PENDING' WHERE analysis_status = 'FAILED' AND id IN (
         SELECT json_extract(detail, '$.gameId') FROM audit_log
         WHERE event = 'ANALYSIS_FAILED' AND created_at >= ? AND json_extract(detail, '$.error') LIKE 'Background job%')`, [sinceIso]);
  };
  const runPipeline = (fn: () => Promise<unknown>) => track(bg.run({ title: 'Chess Instinct', text: 'Analysing your game' }, async () => {
    const since = time.nowIso();
    try { await fn(); } finally { if (bg.aborted) await abortedAnalysisToPending(since).catch(() => undefined); }
  }).catch((e: unknown) => { if (!(e instanceof JobCancelledError)) throw e; }));

  const onGameCompleted = async (gameId: string) => {
    const g = await gamesRepo.getById(gameId);
    if (g?.source === 'IN_APP_ENDGAME') { try { await recordSparringMetrics(db, gameId); } catch { /* metrics are best-effort */ } }
    if (g?.source === 'IN_APP_CALIBRATION') {
      // Legacy mode: the game counts in the open run (opened if createGame could not, never duplicated).
      const initialDone = !!(await db.get("SELECT 1 FROM calibration_runs WHERE run_type = 'INITIAL' AND completed_at IS NOT NULL LIMIT 1"));
      await cal.recordAssessmentGame(db, await cal.openRunIfNone(db, ids, initialDone ? 'MONTHLY' : 'INITIAL'), gameId);
    }
    if (g?.source === 'IN_APP_SPARRING') {
      // D-29: the first real Sparring games refine the provisional rating (best-effort, never blocks the game end).
      try { if ((await cal.refineRatingFromSparring(db, ids, time)) !== null) await refreshOrchestrator(); } catch { /* the rating simply stays as it was */ }
    }
    // Not awaited: resign()/commitMove() must return immediately; the analysis runs in the background.
    void runPipeline(() => pipeline.onGameCompleted(gameId));
  };

  /** LINE_TEST: while the game follows the chosen repertoire line, the engine replies with the line's moves (FR-OPEN-06). */
  let pendingLineTestId: string | null = null; // set while a LINE_TEST game is being created (engine may move first)
  const chooseMove: typeof orchestrator.chooseMove = async (req) => {
    if (req.mode === 'LINE_TEST') {
      const active = await gamesRepo.getActive();
      const lineId = active ? (await lineTestFor(db, active.id)) ?? pendingLineTestId : null;
      if (active && lineId) {
        const book = await lineTestBookMove(db, lineId, req.history, active.playerColor === 'WHITE' ? 'BLACK' : 'WHITE');
        if (book) return { uci: book, impl: engine.impl };
      }
    }
    return orchestrator.chooseMove(req);
  };
  const games = new CoreGameService({
    db, time, ids, drawRules: evaluateDrawState, coach,
    engine: { chooseMove: (req) => chooseMove(req) },
    onGameCompleted,
  });
  const backup = new CoreBackupService({ db, secretStore: deps.secrets, time, ids, openBytes: deps.openBytes });

  // ---------------------------------------------------------------- settings
  const touchMove = new Map<string, boolean>();
  const readSettings = async (): Promise<AppSettings> => {
    const s = (await profileRepo.get())?.settings ?? ({} as Record<string, unknown>);
    const ui = (s.ui ?? {}) as Partial<AppSettings>;
    const rate = typeof s.shock_injection_rate === 'number' ? s.shock_injection_rate : 0.28;
    return {
      theme: ui.theme ?? 'system', touchMoveDefault: s.touch_move_strict === true, fadingBoardDefault: ui.fadingBoardDefault ?? false,
      shockPct: Math.round((rate <= 1 ? rate * 100 : rate)), backupReminderWeekly: false, keepAwake: ui.keepAwake ?? true,
      botSparring: ui.botSparring ?? false,
      // An unknown or missing value falls back to the board the app has always shown.
      boardTheme: ui.boardTheme === 'green' || ui.boardTheme === 'paper' ? ui.boardTheme : 'classic',
      pieceTheme: ui.pieceTheme === 'bold' ? 'bold' : 'classic',
    };
  };

  // ---------------------------------------------------------------- live-game views
  const nativeConfigured = deps.nativeEngineConfigured ?? false;
  const engineFallback = () => engine.failovers > 0 || (nativeConfigured && engine.currentImpl === 'STOCKFISH_WASM');

  const liveView = async (gameId: string): Promise<LiveGameView> => {
    const g = await gamesRepo.getById(gameId);
    if (!g) throw new Error(`Game ${gameId} not found`);
    const mode = SOURCE_TO_MODE.get(g.source);
    if (!mode) throw new Error('Imported games have no live view; open them in Review');
    const moves = await movesRepo.listByGame(gameId);
    const active = g.status === 'ACTIVE';
    const fens = [g.startingFen, ...moves.map((m) => m.fenAfter)];
    const av = active ? await games.getActiveGame() : null;
    const settings = await readSettings();
    return {
      id: g.id, mode, engineProfile: g.engineProfile ?? 'LADDER_SPARRING_HUMANLIKE', engineImpl: g.engineImpl ?? engine.impl,
      ...(g.engineStrengthCap !== null ? { engineStrengthCap: g.engineStrengthCap } : {}),
      playerColor: g.playerColor, startingFen: g.startingFen, fen: g.currentFen,
      moves: moves.map((m) => ({ ply: m.ply, san: m.san, uci: m.uci, side: m.side })),
      clock: { ...g.clock }, timeControl: g.timeControl, status: g.status, result: g.result,
      ...(g.terminationReason ? { terminationReason: g.terminationReason } : {}),
      claimable: active ? evaluateDrawState(fens).claimable : [],
      automaticEnd: !active && g.terminationReason && AUTOMATIC.includes(g.terminationReason) ? (g.terminationReason as AutomaticEnd) : null,
      touchMoveStrict: touchMove.get(g.id) ?? settings.touchMoveDefault,
      engineFallback: engineFallback(), opponentName: g.opponentName,
      coachingHold: av?.gameId === g.id ? av.coachingHold : false,
    };
  };

  /** Teaching modes only: a flagged move becomes the COACHING pause payload. Tournament modes never get one. */
  const coachingOf = async (r: CoreCommitResult): Promise<CoachingPause | undefined> => {
    if (!r.move || r.mode === null || TOURNAMENT_MODES.includes(r.mode)) return undefined;
    const autopsy = r.mode === 'COACHING' ? r.autopsy : r.mode === 'ENDGAME' ? r.feedback?.autopsy ?? null : null;
    if (!autopsy) return undefined;
    const rec = await movesRepo.getByPly(r.gameId, r.move.ply);
    if (!rec) return undefined;
    return { moveId: rec.id, fenBefore: rec.fenBefore, fenAfter: rec.fenAfter, autopsy };
  };

  // ---------------------------------------------------------------- heartbeat + lifecycle
  let liveGameId: string | null = null;
  const timers = deps.timers ?? { setInterval: (fn: () => void, ms: number) => globalThis.setInterval(fn, ms), clearInterval: (h: unknown) => globalThis.clearInterval(h as ReturnType<typeof setInterval>) };
  let beat: unknown = null;
  const setLive = (id: string | null) => {
    liveGameId = id;
    if (id && beat === null) beat = timers.setInterval(() => { void games.heartbeat().then((r) => { if (!r || !('fen' in r)) setLive(null); }, () => undefined); }, deps.heartbeatMs ?? 5000);
    if (!id && beat !== null) { timers.clearInterval(beat); beat = null; }
  };
  const trackLive = (v: LiveGameView) => { setLive(v.status === 'ACTIVE' ? v.id : null); return v; };

  const stopLifecycle = deps.watchLifecycle?.({
    onPause: async () => { await games.onAppPause('BACKGROUNDED'); },
    onResume: async () => { const v = await games.onAppResume(); if (v?.awaitingEngine && !v.paused) await games.continueEngineTurn(v.gameId); },
  });

  // ---------------------------------------------------------------- start-up: recover, drain staged imports, analyse
  const startActive = await games.getActiveGame();
  if (startActive) setLive(startActive.gameId);
  if (deps.drainStagedGames) {
    void track(deps.drainStagedGames(async (line) => { await gamesSync.ingestGameJson(line); }).catch(() => undefined)
      .then(() => { if (deps.analyseOnStart !== false) return runPipeline(() => pipeline.analysePending()); }));
  } else if (deps.analyseOnStart !== false) {
    void runPipeline(() => pipeline.analysePending());
  }

  const summaryOf = (g: GameRecord): GameSummary => ({
    id: g.id, mode: SOURCE_TO_MODE.get(g.source) ?? null, source: g.source, engineProfile: g.engineProfile ?? 'HUMAN_OPPONENT',
    playerColor: g.playerColor, opponentName: g.opponentName, result: g.result, status: g.status, startedAt: g.startedAt,
    ...(g.completedAt ? { completedAt: g.completedAt } : {}), ...(g.openingName ? { openingName: g.openingName } : {}),
    analysisStatus: g.analysisStatus,
  });

  // Persisted bot-game lock (M-2 audit): from the moment the LICHESS_BOT_GAME audit row is written (before the challenge is
  // even sent) until a LICHESS_BOT_GAME_ENDED row exists, analysis stays locked, even when the stream cannot be (re)opened
  // (signed out, token discarded) or the app crashed between the challenge and the game id being stored.
  // `pending` = this process is inside the challenge round trip (intent persisted, game id not stored yet); `sinceMs` = when the
  // intent was written. Re-audit M-2: a lock in either state is never lifted by a (possibly stale) empty /api/account/playing.
  interface BotLock { key: string; lichessGameId: string | null; sinceMs: number; pending: boolean }
  const MIN_LOCK_AGE_MS = 60_000;
  const lockReleasableByLichess = (l: BotLock) => !l.pending && time.nowMs() - l.sinceMs >= MIN_LOCK_AGE_MS;
  let persistedLock: BotLock | null = null;
  const LOCK_MESSAGE = 'A Lichess game you started has not been confirmed as finished. Analysis stays locked (fair play) until Lichess confirms it, or you confirm in Settings that the game is over.';
  const REMOTE_LOCK_CACHE_MS = 10_000;
  let remoteClearAtMs = -Infinity;
  /** Lifts the persisted lock (writes the ENDED row). Only called after Lichess confirmed no game, or the player confirmed. */
  const releasePersistedLock = async (how: string) => {
    const l = persistedLock;
    if (!l) return;
    await markBotGameEnded({ lichessGameId: l.lichessGameId ?? '', lockKey: l.key }, undefined, how);
    persistedLock = null;
  };
  /** Why the bot-game lock holds, or null. A lock that only rests on the audit row is lifted when Lichess confirms no game is running. */
  const botLockReason = async (): Promise<string | null> => {
    if (hasOngoingLichessGame()) return 'bot game in progress';
    if (persistedLock) {
      if (await deps.connectivity.isOnline().catch(() => false)) {
        const r = await fetchNowPlaying(queue, getToken);
        if (r.kind === 'clear' && persistedLock && lockReleasableByLichess(persistedLock)) await releasePersistedLock('LICHESS_CONFIRMED');
      }
      if (persistedLock) return LOCK_MESSAGE;
    }
    return null;
  };
  /**
   * Invariant 5 (remote part, H2 audit): when signed in and online, ask Lichess (GET /api/account/playing) whether the account
   * is playing a game anywhere (Lichess app, website, another device). Any game in progress locks engine output. If Lichess
   * cannot be reached while online the check fails closed. RESIDUAL RISK: offline or signed out, the app cannot know about a
   * live game elsewhere; then fair play rests on the player (documented in the build guide and About).
   */
  const assertNoRemoteLiveGame = async () => {
    if (time.nowMs() - remoteClearAtMs < REMOTE_LOCK_CACHE_MS) return;
    if (!(await deps.connectivity.isOnline().catch(() => false))) return;
    const r = await fetchNowPlaying(queue, getToken);
    if (r.kind === 'playing') throw new LiveGameAnalysisBlockedError('you are playing a game on Lichess right now');
    if (r.kind === 'unknown') throw new LiveGameAnalysisBlockedError('could not confirm with Lichess that you are not in a live game; try again in a moment');
    if (r.kind === 'clear') remoteClearAtMs = time.nowMs();
  };

  /** Invariant 5 + FR-LICH-09: no engine output while any live game (in-app tournament game, Lichess bot game or a game on the Lichess account) runs. */
  const assertNoLiveGame = async (what: string, opts: { allowEndgameGameId?: string } = {}) => {
    assertNoAnalysisForLiveHumanGames(botGame?.session ?? null);
    const lock = await botLockReason();
    if (lock) throw new LiveGameAnalysisBlockedError(lock);
    const active = await gamesRepo.getActive();
    if (active && !(opts.allowEndgameGameId && active.id === opts.allowEndgameGameId && active.source === 'IN_APP_ENDGAME')) {
      throw new Error(`${what} is locked while a game is in progress (fair play)`);
    }
    await assertNoRemoteLiveGame();
  };

  // ---------------------------------------------------------------- Lichess bot sparring (FR-LICH-09)
  interface BotLocal {
    session: BotGameSession; lichessGameId: string; botName: string; botId: string; moves: string[]; whiteMs: number; blackMs: number; status: string;
    ongoing: boolean; winner?: 'white' | 'black'; message?: string; initialSec: number; incrementSec: number; startedAtMs: number; persisted: number; finalised: boolean; lockKey: string;
  }
  const RESUMING_MESSAGE = 'Resuming your Lichess game…';
  let botGame: BotLocal | null = null;
  const botListeners = new Set<(v: BotGameView) => void>();
  const readBotSetting = async () => (await readSettings()).botSparring;
  let botEnabled = false;
  const bridge = deps.stream ? new BotBridge({
    queue, stream: deps.stream, db, getToken, get enabled() { return botEnabled; },
    ...(deps.scheduler ? { scheduler: deps.scheduler } : {}), ...(deps.botReconnectBackoffMs ? { reconnectBackoffMs: deps.botReconnectBackoffMs } : {}),
  }) : null;
  const botResult = (b: BotLocal): GameResult => (b.ongoing ? '*' : b.winner === 'white' ? '1-0' : b.winner === 'black' ? '0-1' : ['draw', 'stalemate', 'outoftime', 'timeout'].includes(b.status) && !b.winner ? '1/2-1/2' : '*');
  const botView = (b: BotLocal): BotGameView => {
    const sans = uciLineToSan(START_FEN, b.moves);
    let fen = START_FEN;
    const moves = b.moves.map((u, i) => { const side = i % 2 === 0 ? 'WHITE' as const : 'BLACK' as const; fen = playUci(fen, u); return { ply: i + 1, san: sans[i] ?? u, uci: u, side }; });
    return {
      lichessGameId: b.lichessGameId, botName: b.botName, playerColor: b.session.myColor === 'white' ? 'WHITE' : b.session.myColor === 'black' ? 'BLACK' : null,
      startingFen: START_FEN, fen, moves, whiteMs: b.whiteMs, blackMs: b.blackMs, status: b.status, ongoing: b.ongoing, result: botResult(b),
      ...(b.message ? { message: b.message } : {}),
    };
  };
  const notifyBot = () => { if (botGame) { const v = botView(botGame); for (const l of botListeners) l(v); } };
  /** Invariant 2: every move of the bot game is written to SQLite (one transaction) before anything else happens. */
  const persistBotMoves = async (b: BotLocal, moves: string[]) => {
    if (moves.length <= b.persisted) return;
    await db.transaction(async () => {
      for (let i = b.persisted; i < moves.length; i++) {
        await db.run("INSERT INTO audit_log (id, event, detail, created_at) VALUES (?, 'LICHESS_BOT_MOVE', ?, ?)",
          [ids.newId(), JSON.stringify({ lichessGameId: b.lichessGameId, ply: i + 1, uci: moves[i] }), time.nowIso()]);
      }
    });
    b.persisted = moves.length;
  };
  const finaliseBotGame = async (b: BotLocal) => {
    if (b.finalised) return;
    b.finalised = true;
    const me = (await oauth.getLinkedAccount())?.username ?? 'me';
    const meP = { user: { name: me, id: me.toLowerCase() } };
    const botP = { user: { name: b.botName, id: b.botId, title: 'BOT' } };
    const white = b.session.myColor === 'black' ? botP : meP;
    const black = b.session.myColor === 'black' ? meP : botP;
    const json: LichessGameJson = {
      id: b.lichessGameId, rated: false, variant: 'standard', createdAt: b.startedAtMs, lastMoveAt: time.nowMs(), status: b.status,
      players: { white, black }, ...(b.winner ? { winner: b.winner } : {}), moves: uciLineToSan(START_FEN, b.moves).join(' '),
      clock: { initial: b.initialSec, increment: b.incrementSec },
    };
    try {
      const id = await gamesSync.ingestGameJson(json);
      if (id) {
        await db.run("UPDATE games SET source = 'LICHESS_BOT_BRIDGE', engine_profile = 'LICHESS_BOT' WHERE id = ?", [id]);
        void runPipeline(() => pipeline.analysePending()); // analysis only after the game is over
      }
    } catch { b.message = 'The game is over; it will be imported with your next Lichess sync.'; }
  };
  const onBotState = (st: BotGameState) => {
    const b = botGame;
    if (!b) return;
    b.moves = st.moves; b.whiteMs = st.wtimeMs; b.blackMs = st.btimeMs; b.status = st.status; if (st.winner) b.winner = st.winner;
    if (b.message === RESUMING_MESSAGE) delete b.message;
    void persistBotMoves(b, st.moves).then(notifyBot, notifyBot);
  };
  const onBotEnd = (st: BotGameState) => {
    const b = botGame;
    if (!b) return;
    b.ongoing = false;
    onBotState(st);
    void persistBotMoves(b, st.moves).then(() => finaliseBotGame(b)).then(() => markBotGameEnded(b, st), () => markBotGameEnded(b, st)).then(notifyBot, notifyBot);
  };
  const onBotConnection = (c: 'OPEN' | 'RECONNECTING' | 'CLOSED') => {
    const b = botGame;
    if (!b || !b.ongoing) return;
    if (c === 'RECONNECTING') b.message = 'Lost the connection to Lichess; reconnecting. Your game stays in place and analysis stays locked until Lichess confirms it ended.';
    else delete b.message;
    notifyBot();
  };
  // M-3: the bot game is persisted (start row, one row per move, end row) so that an app restart or a dropped stream can
  // never lift the analysis lock before Lichess confirms the game is over. Rows live in audit_log (no schema change).
  const BOT_GAME_EVENT = 'LICHESS_BOT_GAME';
  const BOT_GAME_ENDED_EVENT = 'LICHESS_BOT_GAME_ENDED';
  /** Lock key of a start row: legacy rows are `botgame-<gameId>` (key = game id); intent rows are `botgame-intent-<uuid>`. */
  const lockKeyOf = (rowId: string) => rowId.replace(/^botgame-/, '');
  /** Written BEFORE the challenge request: a crash between the request and the stored game id still leaves a lock. */
  const persistBotIntent = async (info: { botName: string; botId: string; initialSec: number; incrementSec: number; startedAtMs: number }): Promise<string> => {
    const rowId = `botgame-intent-${ids.newId()}`;
    await db.run('INSERT INTO audit_log (id, event, detail, created_at) VALUES (?, ?, ?, ?)', [rowId, BOT_GAME_EVENT, JSON.stringify({ ...info, lichessGameId: null, intent: true }), time.nowIso()]);
    persistedLock = { key: lockKeyOf(rowId), lichessGameId: null, sinceMs: info.startedAtMs, pending: true };
    return lockKeyOf(rowId);
  };
  /** The challenge returned a game id: store it on the intent row. */
  const attachBotGameId = async (key: string, lichessGameId: string) => {
    await db.run("UPDATE audit_log SET detail = json_set(detail, '$.lichessGameId', ?) WHERE id = ?", [lichessGameId, `botgame-${key}`]);
    // Re-arm unconditionally: the challenge round trip is over and a real game exists, so the lock must hold (even if something
    // cleared the in-memory lock meanwhile). It then waits for an ENDED row, Lichess (after MIN_LOCK_AGE_MS) or the player.
    persistedLock = { key, lichessGameId, sinceMs: persistedLock?.key === key ? persistedLock.sinceMs : time.nowMs(), pending: false };
  };
  /** The challenge request failed without a definite refusal: the round trip is over, the lock stays (age rule still applies). */
  const endChallengePending = (key: string) => { if (persistedLock?.key === key) persistedLock = { ...persistedLock, pending: false }; };
  const markBotGameEnded = async (b: { lichessGameId: string; lockKey?: string }, st?: BotGameState, how?: string) => {
    const key = b.lockKey ?? b.lichessGameId;
    await db.run('INSERT OR IGNORE INTO audit_log (id, event, detail, created_at) VALUES (?, ?, ?, ?)', [
      `botgame-end-${key}`, BOT_GAME_ENDED_EVENT, JSON.stringify({ lichessGameId: b.lichessGameId || null, status: st?.status ?? null, ...(how ? { how } : {}) }), time.nowIso()]);
    if (persistedLock?.key === key) persistedLock = null;
  };
  /**
   * Start-up (M-2 audit): the newest persisted bot game / challenge intent with no ENDED row holds the analysis lock whatever
   * happens next (no stream dependency, signed out, token discarded, crash before the game id was stored). It is resumed
   * (stream + /api/account/playing) when possible. It lifts only when the game's end is recorded, when /api/account/playing
   * confirms no game is running, or when the player confirms in Settings that the game is over.
   */
  const recoverBotGame = async () => {
    const starts = await db.all<{ id: string; detail: string }>('SELECT id, detail FROM audit_log WHERE event = ? ORDER BY rowid DESC', [BOT_GAME_EVENT]);
    type Open = { key: string; lichessGameId: string | null; botName: string; botId: string; initialSec: number; incrementSec: number; startedAtMs: number };
    const open: Open[] = [];
    for (const r of starts) {
      let d: Partial<Open>;
      try { d = JSON.parse(r.detail) as Partial<Open>; } catch { continue; }
      const key = lockKeyOf(r.id);
      if (await db.get('SELECT 1 FROM audit_log WHERE id = ?', [`botgame-end-${key}`])) continue;
      open.push({ key, lichessGameId: d.lichessGameId ?? null, botName: d.botName ?? 'bot', botId: d.botId ?? '', initialSec: d.initialSec ?? 0, incrementSec: d.incrementSec ?? 0, startedAtMs: d.startedAtMs ?? 0 });
    }
    if (open.length === 0) return;
    // Only the newest can still be running (a challenge needs no ongoing game); older unended rows are history.
    for (const old of open.slice(1)) await markBotGameEnded({ lichessGameId: old.lichessGameId ?? '', lockKey: old.key });
    const d = open[0]!;
    persistedLock = { key: d.key, lichessGameId: d.lichessGameId, sinceMs: d.startedAtMs, pending: false }; // the lock holds from here, whatever follows
    if (!bridge || !d.lichessGameId) return; // nothing to resume: Lichess confirmation or the player's confirmation lifts it
    const moves = (await db.all<{ detail: string }>("SELECT detail FROM audit_log WHERE event = 'LICHESS_BOT_MOVE' ORDER BY rowid")).flatMap((r) => {
      try { const m = JSON.parse(r.detail) as { lichessGameId?: string; ply?: number; uci?: string }; return m.lichessGameId === d.lichessGameId && m.uci && m.ply ? [m as { ply: number; uci: string }] : []; } catch { return []; }
    }).sort((a, b) => a.ply - b.ply).map((m) => m.uci);
    botEnabled = true; // reading a game the player already started does not need the Settings switch
    try {
      const session = await bridge.startGame(d.lichessGameId, { onState: (st) => onBotState(st), onEnd: (st) => onBotEnd(st), onConnection: (c) => onBotConnection(c),
        onError: (e) => { if (botGame) { botGame.message = e.message; notifyBot(); } } });
      botGame = {
        session, lichessGameId: d.lichessGameId, botName: d.botName, botId: d.botId, moves, whiteMs: d.initialSec * 1000, blackMs: d.initialSec * 1000, status: 'started',
        ongoing: true, initialSec: d.initialSec, incrementSec: d.incrementSec, startedAtMs: d.startedAtMs, persisted: moves.length, finalised: false,
        message: RESUMING_MESSAGE, lockKey: d.key,
      };
    } catch { /* signed out / scopes missing: the persisted lock above still holds */ }
  };
  const botAvailability = async (): Promise<{ available: boolean; reason: string | null }> => {
    if (!bridge) return { available: false, reason: 'Bot sparring needs a native streaming connection that this build does not include yet.' };
    if (!(await readBotSetting())) return { available: false, reason: 'Switch on "Lichess bot sparring" in Settings, then sign in to Lichess again.' };
    if (!(await deps.connectivity.isOnline())) return { available: false, reason: 'Lichess features need internet' };
    const acct = await oauth.getLinkedAccount();
    if (!acct) return { available: false, reason: 'Sign in with Lichess first.' };
    if (!acct.scopes.includes('board:play') || !acct.scopes.includes('challenge:write')) return { available: false, reason: 'Sign in to Lichess again so the app may play bot games (board:play, challenge:write).' };
    return { available: true, reason: null };
  };

  await recoverBotGame().catch(() => undefined);

  // ---------------------------------------------------------------- first-run puzzle pack (C-3)
  let packProgress: PuzzlePackProgress = { status: 'IDLE', imported: 0, total: 0 };
  const packListeners = new Set<(p: PuzzlePackProgress) => void>();
  const setPack = (p: PuzzlePackProgress) => { packProgress = p; for (const l of packListeners) l(p); };
  let packRun: Promise<void> | null = null;
  /** Imports the bundled pack in the background (skips an already-imported one; tolerates a missing pack). */
  const startPuzzlePackImport = (): Promise<void> => {
    const pk = deps.puzzlePack;
    if (!pk) return Promise.resolve();
    if (packRun) return packRun;
    setPack({ status: 'IMPORTING', imported: 0, total: 0 });
    const lead = pk.startDelayMs ? new Promise<void>((r) => setTimeout(r, pk.startDelayMs)) : Promise.resolve();
    packRun = lead.then(() => importBundledPuzzlePack(db, pk.source, {
      nowIso: () => time.nowIso(), ...(pk.yieldMs ? { yieldMs: pk.yieldMs } : {}), ...(pk.batchRows ? { batchRows: pk.batchRows } : {}),
      onProgress: (imported, total) => setPack({ status: 'IMPORTING', imported, total }),
    })).then((r) => setPack({ status: r.status, imported: r.puzzles, total: r.puzzles }), async (e: unknown) => {
      const error = e instanceof Error ? e.message : String(e);
      setPack({ status: 'FAILED', imported: 0, total: 0, error });
      try { await db.run("INSERT INTO audit_log (id, event, detail, created_at) VALUES (?, 'PUZZLE_PACK_IMPORT_FAILED', ?, ?)", [ids.newId(), JSON.stringify({ error }), time.nowIso()]); } catch { /* best effort */ }
    }).finally(() => { packRun = null; });
    return track(packRun);
  };
  void startPuzzlePackImport();

  // ---------------------------------------------------------------- reminders (H-10)
  const syncReminders = async (askPermission = false): Promise<void> => {
    if (!deps.reminders) return;
    try {
      const st = await readSettings();
      const t = (await cal.readSettings(db)).tournament;
      await deps.reminders.apply(planReminders({ now: new Date(time.nowMs()), tournament: t ? { name: t.name, date: t.date } : null, backupWeekly: st.backupReminderWeekly }), { askPermission });
    } catch { /* reminders are best-effort and never block the app */ }
  };
  void track(syncReminders(false));

  // ---------------------------------------------------------------- monthly re-calibration + Day-30 proposals (H-11)
  const runMaintenance = async (): Promise<MaintenanceReport> => {
    const r = await training.maintenance.runDue();
    if (r.monthly.ran) await refreshOrchestrator(); // new rating → new ladder strengths
    return r;
  };
  if (deps.maintenanceOnStart !== false) void track(runMaintenance().then(() => undefined, () => undefined));

  const requireLichessOnline = async () => {
    if (!(await deps.connectivity.isOnline())) throw new Error('Lichess features need internet');
    if (!(await getToken())) throw new Error('Sign in with Lichess first.');
  };
  const studyView = (arsenalId: string, studyId: string, state: SyncState): StudySyncView => ({
    arsenalId, studyId, state, message: STUDY_MESSAGE[state], canPush: state !== 'IN_SYNC', canPull: state === 'REMOTE_AHEAD' || state === 'CONFLICT',
  });

  const lichessStatus = async (): Promise<LichessStatus> => {
    const acct = await oauth.getLinkedAccount();
    const online = await deps.connectivity.isOnline();
    const last = await db.get<{ t: string | null }>("SELECT MAX(created_at) AS t FROM audit_log WHERE event = 'LICHESS_SYNC'");
    return { signedIn: !!acct, username: acct?.username ?? null, online, lastSyncAt: last?.t ?? null };
  };

  // ---------------------------------------------------------------- review-only analysis (M-2)
  const REVIEW_ONLY_MESSAGE = 'Engine analysis is only available for positions from your own finished games (fair play: there is no free position analysis).';
  const key4 = (fen: string) => fen.trim().split(/\s+/).slice(0, 4).join(' ');
  const isDerivedFromReviewedGame = async (fen: string, ctx?: ReviewAnalysisContext): Promise<boolean> => {
    const target = key4(fen);
    if (!ctx) {
      // Exact position of any COMPLETED game (stored FENs are "<4 fields> <halfmove> <fullmove>", so a prefix match is exact).
      const like = `${target} %`;
      return !!(await db.get(
        `SELECT 1 FROM games g WHERE g.status = 'COMPLETED' AND (g.starting_fen LIKE ? OR EXISTS (
           SELECT 1 FROM game_moves m WHERE m.game_id = g.id AND (m.fen_after LIKE ? OR m.fen_before LIKE ?))) LIMIT 1`, [like, like, like]));
    }
    const g = await gamesRepo.getById(ctx.gameId);
    if (!g || g.status !== 'COMPLETED') return false;
    if (!Number.isInteger(ctx.fromPly) || ctx.fromPly < 0) return false;
    let base: string | undefined = g.startingFen;
    if (ctx.fromPly > 0) base = (await movesRepo.getByPly(ctx.gameId, ctx.fromPly))?.fenAfter;
    if (!base) return false;
    const line = ctx.variation ?? [];
    if (line.length > 80) return false;
    let cur = base;
    for (const u of line) {
      try { cur = playUci(cur, u); } catch { return false; } // an illegal move is not "derived"
    }
    return key4(cur) === target;
  };

  /**
   * Engine lines for a position of a REVIEWED game only (M-2 / Invariant 5: no free-FEN analysis box). Without `ctx` the
   * position must be an exact position of a completed game; with `ctx` it may also be reached from one of that game's
   * positions by a legal side variation (the review board's local copy).
   */
  const analysePositionImpl = async (fen: string, ctx?: ReviewAnalysisContext): Promise<PvLine[]> => {
    await assertNoLiveGame('Engine analysis');
    if (!(await isDerivedFromReviewedGame(fen, ctx))) throw new Error(REVIEW_ONLY_MESSAGE);
    return (await engine.analyse(fen, { ...analysisLimits(), multiPv: 3 })).lines;
  };

  // ---------------------------------------------------------------- native file exports (C-1)
  const noExport: FileExportOutcome = { ok: false, via: 'saveAs', fileName: '', error: 'Saving files is not available on this device.' };
  const handOff = async (bytes: Uint8Array, fileName: string, via: 'saveAs' | 'share', mimeType: string): Promise<FileExportOutcome> => {
    if (!deps.exportFile) return { ...noExport, via, fileName };
    try { return { ...(await deps.exportFile(bytes, fileName, { via, mimeType })), fileName }; } catch (e) { return { ok: false, via, fileName, error: e instanceof Error ? e.message : 'file export failed' }; }
  };
  const textBytes = (t: string) => new TextEncoder().encode(t);
  /** Pending explanation reports as a Markdown file. They are marked exported only AFTER the hand-off succeeded. */
  const collectReports = async () => {
    const rows = await db.all<{ id: string; note: string | null; template_id: string | null; content_item_id: string | null; created_at: string }>(
      "SELECT id, note, template_id, content_item_id, created_at FROM template_events WHERE event = 'PLAYER_REPORT' AND exported_at IS NULL ORDER BY created_at");
    const lines = rows.map((r) => {
      let n: { note?: string; moveId?: string | null; templateIds?: string[] } = {};
      try { n = JSON.parse(r.note ?? '{}') as typeof n; } catch { n = { note: r.note ?? '' }; }
      return `- ${r.created_at} templates=${(n.templateIds ?? [r.template_id]).filter(Boolean).join(',') || '-'} content=${r.content_item_id ?? '-'} move=${n.moveId ?? '-'} note=${(n.note ?? '').replace(/\s+/g, ' ')}`;
    });
    const now = time.nowIso();
    return { rows, now, fileName: `explanation-reports-${now.slice(0, 10)}.md`, text: ['# Chess Instinct — explanation reports', '', ...lines].join('\n'), count: rows.length };
  };
  const markReportsExported = async (rows: Array<{ id: string }>, now: string) => {
    await db.transaction(async () => { for (const r of rows) await db.run('UPDATE template_events SET exported_at = ? WHERE id = ?', [now, r.id]); });
  };

  // ---------------------------------------------------------------- backup / restore / delete-all
  const BACKUP_MESSAGES: Record<string, string> = {
    BACKUP_INVALID: 'That file is not a Chess Instinct backup. Nothing was changed.',
    BACKUP_CHECKSUM_MISMATCH: 'This backup is damaged (its checksum does not match). Nothing was changed.',
    BACKUP_CHECKSUM_MISSING: 'This backup cannot be verified (no checksum), so it was refused. Nothing was changed.',
    ACTIVE_GAME_IN_BACKUP: 'This backup was taken while a game was in progress. To keep the no-takeback rule it cannot be restored. Nothing was changed.',
    ACTIVE_GAME_IN_PROGRESS: 'Finish or resign your game in progress first, then try again. Nothing was changed.',
    BACKUP_INCONSISTENT: 'The games in this backup do not add up (moves and positions disagree), so it was refused. Nothing was changed.',
    SCHEMA_VERSION_MISMATCH: 'This backup was made by a different version of the app and cannot be restored here. Nothing was changed.',
    TOKEN_IN_DATABASE: 'This backup contains a Lichess sign-in token, which must never be stored in a backup, so it was refused. Nothing was changed.',
  };
  const backupMessage = (e: BackupError) => BACKUP_MESSAGES[e.code] ?? e.message;
  const backupSvc = {
    async export() {
      try {
        const f = await backup.exportBackup();
        return { fileName: `chessboom-${f.manifest.createdAt.slice(0, 10)}.gfbak`, bytes: f.bytes };
      } catch (e) {
        if (e instanceof BackupError) throw new Error(e.message); // already player-readable ("Finish or resign the game first: …")
        throw e;
      }
    },
    async restore(file: Uint8Array) {
      // `file` is the picked file exactly as saved (the self-describing container): the checksum, active-game and
      // consistency checks all run inside backup.restoreBackup (H-2).
      if (await botLockReason()) return { ok: false, message: 'Finish your Lichess bot game first (or confirm in Settings that it is over), then restore. Nothing was changed.' };
      try {
        const r = await backup.restoreBackup(file);
        try { await seedEverything(db); } catch { /* an older backup keeps its own content rows */ }
        budgets = validBudgets((await profileRepo.get())?.deviceBudgets);
        await refreshOrchestrator();
        const active = await games.getActiveGame();
        setLive(active?.gameId ?? null);
        void startPuzzlePackImport(); // the backup may predate / lack the puzzle pack
        void syncReminders(false);
        return { ok: true, message: `Backup restored (${r.tableCounts.games ?? 0} games).` };
      } catch (e) {
        return { ok: false, message: e instanceof BackupError ? backupMessage(e) : e instanceof Error ? e.message : String(e) };
      }
    },
    /**
     * FR-DATA-03. Delete-all is not an escape from a live game (M-6): while a game is in progress it refuses, with no
     * side effect, unless the caller passes `{ resignActiveGame: true }` after the player confirmed that the game is
     * resigned (recorded as a loss) first.
     */
    async deleteAllData(opts?: { resignActiveGame?: boolean }) {
      if (await botLockReason()) throw new Error('Finish or resign your Lichess bot game first (or confirm in Settings that it is over): Delete all data cannot end a live game silently.');
      if ((await gamesRepo.getActive()) && !opts?.resignActiveGame) throw Object.assign(new Error('Resign your game in progress first: Delete all data would end it, and that is recorded as a loss. Nothing was changed.'), { code: 'ACTIVE_GAME_IN_PROGRESS' });
      setLive(null);
      try { await oauth.signOut(); } catch { /* offline: the token is still erased below */ }
      await backup.deleteAllData(deps.secrets, opts?.resignActiveGame ? { resignActiveGame: true } : {});
      await deps.secrets.clearAll?.();
      await deps.resetBackgroundSync?.();
      await deps.reminders?.cancelAll();
      touchMove.clear();
      budgets = undefined;
      botGame = null;
      await cal.ensureProfile(db, time);
      await training.readiness.seedDefaults();
      await seedEverything(db); // FR-DATA-03 empties shipped tables too: put the verified content back
      await refreshOrchestrator();
      void startPuzzlePackImport(); // the pack is an app asset, not user data: bring the puzzles back
      void syncReminders(false);
    },
  };

  // ---------------------------------------------------------------- training facade (+ Novelty Lab as a background job, M-7)
  const novelty = new NoveltyJobs({
    db, time, explorer, analysis: engine, isOnline: () => deps.connectivity.isOnline(), hasLichessToken: async () => !!(await getToken()),
    assertAnalysisAllowed: (what) => assertNoLiveGame(what), budgets: () => budgets, jobs: bg,
  });
  const trainingCore = createRealTraining({
    jobs: bg, novelty,
      db, time, ids, training, tablebase, isOnline: () => deps.connectivity.isOnline(),
      analysis: engine, explorer, hasLichessToken: async () => !!(await getToken()),
      fetchOpponentPgn: async (username) => fetchUserGamesPgn(queue, username, { token: await getToken() }),
      assertAnalysisAllowed: (what, opts) => assertNoLiveGame(what, opts ?? {}),
      runBenchmark: async () => {
        await assertNoLiveGame('The engine benchmark');
        const b = await runBenchmark(engine, { ...deps.benchmarkOptions, time });
        await profileRepo.updateDeviceBudgets(b, time.nowIso());
        budgets = b;
        await engine.setOption('Threads', b.threads);
        await engine.setOption('Hash', b.hashMb);
        await refreshOrchestrator();
        return b;
      },
      budgets: () => budgets,
      onCalibrationChanged: refreshOrchestrator,
      notImplemented: (m, why) => new NotImplementedError(m, why),
    });
  const trainingSvc = {
    ...trainingCore,
    openings: {
      ...trainingCore.openings,
      /** Starts a paginated Novelty Lab scan in the background and returns at once (poll noveltyStatus). */
      noveltyStart: (ecoRoot: string) => novelty.start(ecoRoot),
      noveltyStatus: () => novelty.status(),
      noveltyCancel: () => novelty.cancel(),
      /** FR-OPEN-07: trap / anti-theory warnings from the arsenals' own notes and the shipped briefings. */
      trapAlerts: (arsenalId?: string) => listTrapAlerts(db, arsenalId),
      /** FR-OPEN-03: shipped model games (GM Solitaire) that belong to a line. */
      modelGames: (nodeId: string) => modelGamesForNode(db, nodeId),
    },
    srs: {
      ...trainingCore.srs,
      /** Adds the trap warnings of each card's position (FR-OPEN-07). `o.repertoireId` drills one set only. */
      async buildSession(o: { repertoireId?: string } = {}) {
        const session = await trainingCore.srs.buildSession(o);
        const traps = await listTrapAlerts(db, undefined, session.cards.map((c) => c.nodeId));
        const by = new Map(traps.map((t) => [t.nodeId, t.alerts]));
        return { ...session, cards: session.cards.map((c) => (by.has(c.nodeId) ? { ...c, traps: by.get(c.nodeId)! } : c)) };
      },
    },
  };
  const analyticsSvc = {
    ...createRealAnalytics({ db, time, training, notImplemented: (m, why) => new NotImplementedError(m, why) }),
    /** Day-30 KPI target proposals waiting for the player (null = none / already decided). Never auto-applied. */
    day30Proposals: (): Promise<Day30Pending | null> => training.maintenance.day30Pending(),
    /** Writes accepted (optionally adjusted) Day-30 targets; `acceptedIds: []` declines them all. */
    acceptDay30: (o: { acceptedIds?: KpiId[]; targetOverrides?: Partial<Record<KpiId, number>> } = {}) => training.maintenance.acceptDay30(o),
    /** Runs whatever re-calibration is due (idempotent) and reports it: the monthly outcome plus pending Day-30 proposals. */
    maintenance: (): Promise<MaintenanceReport> => runMaintenance(),
  };
  const plansSvc = createRealPlans({ db, time, ids, training, onTournamentChanged: () => syncReminders(true) });

  // ---------------------------------------------------------------- AppServices
  const services: Omit<AppServices, 'files' | 'puzzlePack' | 'syncReminders'> = {
    gameService: {
      async createGame(o: CreateGameOptions) {
        { const lock = await botLockReason(); if (lock) throw new Error('Finish your Lichess bot game first (or confirm in Settings that it is over).'); }
        let cap = o.engineStrengthCap;
        if (o.mode === 'CALIBRATION' && cap === undefined) cap = await cal.currentRating(db);
        pendingLineTestId = o.mode === 'LINE_TEST' && o.lineTestId ? o.lineTestId : null;
        const r = await games.createGame({
          mode: o.mode, engineProfile: o.engineProfile, ...(cap !== undefined ? { engineStrengthCap: cap } : {}), playerColor: o.playerColor,
          timeControl: o.timeControl, ...(o.startingFen ? { startingFen: o.startingFen } : {}),
          opponentName: PROFILE_NAME[o.engineProfile] + (engine.impl === 'STOCKFISH_WASM' && nativeConfigured ? ' (backup engine)' : ''),
          playerRatingAtStart: await cal.currentRating(db),
        });
        // Only now that the game exists: a run opened earlier would be orphaned when createGame fails, and two quick taps
        // would open two runs (audit P2). openRunIfNone is one atomic INSERT ... WHERE NOT EXISTS.
        if (o.mode === 'CALIBRATION') {
          const initialDone = !!(await db.get("SELECT 1 FROM calibration_runs WHERE run_type = 'INITIAL' AND completed_at IS NOT NULL LIMIT 1"));
          await cal.startCalibration(db, ids, time, initialDone ? 'MONTHLY' : 'INITIAL');
        }
        if (o.touchMoveStrict !== undefined) touchMove.set(r.game.gameId, o.touchMoveStrict);
        if (o.mode === 'LINE_TEST' && o.lineTestId) await recordLineTest(db, ids.newId(), r.game.gameId, o.lineTestId, time.nowIso());
        pendingLineTestId = null;
        return trackLive(await liveView(r.game.gameId));
      },
      async getActiveGame() {
        const a = await games.getActiveGame();
        if (!a) { setLive(null); return null; }
        return trackLive(await liveView(a.gameId));
      },
      async commitMove(input) {
        let r = await games.commitMove({ gameId: input.gameId, uci: input.uci, clientMoveId: input.clientMoveId, clientTimeSpentMs: input.clientTimeSpentMs });
        if (r.engineReplyPending && r.status === 'ACTIVE') r = await games.continueEngineTurn(input.gameId); // one retry after an engine failure
        const coaching = await coachingOf(r);
        const game = trackLive(await liveView(input.gameId));
        return coaching ? { game, coaching } : { game };
      },
      async claimDraw(gameId: string, rule: ClaimableDraw) { await games.claimDraw({ gameId, rule }); return trackLive(await liveView(gameId)); },
      async resign(gameId) { await games.resign(gameId); return trackLive(await liveView(gameId)); },
      async endBridgeAtCap(gameId) { await games.endBridgeAtCap(gameId); return trackLive(await liveView(gameId)); },
      async checkClock(gameId) { await games.heartbeat(); return trackLive(await liveView(gameId)); },
      async pause(gameId, reason: InterruptionReason) { await games.onAppPause(reason); return liveView(gameId); },
      async resume(gameId) {
        let v = await games.onAppResume();
        if (v && v.gameId === gameId && v.coachingHold) v = await games.resumeAfterCoaching(gameId);
        if (v && v.gameId === gameId && v.awaitingEngine && !v.paused) await games.continueEngineTurn(gameId);
        return trackLive(await liveView(gameId));
      },
      async getReview(gameId): Promise<ReviewView> {
        { const lock = await botLockReason(); if (lock) throw new LiveGameAnalysisBlockedError(lock); } // FR-LICH-09: review unlocks after it
        const rv = await games.getReview(gameId);
        const byId = new Map(rv.moves.map((m) => [m.id, m]));
        const rootMoves: RootMove[] = rv.moves.map((m) => ({ id: m.id, ply: m.ply, side: m.side, fenBefore: m.fenBefore, uci: m.uci, san: m.san, deltaW: m.winProbDrop ?? 0 }));
        const chains: ReviewView['rootCauseChains'] = [];
        for (const m of rv.moves) {
          if (!m.isRootCause || !m.linkedTerminalMoveId) continue;
          const t = byId.get(m.linkedTerminalMoveId);
          if (!t) continue;
          let note = `Move ${positionFromFen(m.fenBefore).fullmoves} was where the problem started.`;
          try {
            note = renderRootCauseChain({ rootMoveId: m.id, terminalMoveId: t.id, rootPly: m.ply, terminalPly: t.ply, flags: structuralFlags(m.fenBefore, m.uci), triggers: [], slideMoveIds: [] }, rootMoves).text;
          } catch { /* keep the plain note */ }
          const chain: RootCauseLink[] = [
            { moveId: m.id, ply: m.ply, san: m.san, note, isRoot: true },
            { moveId: t.id, ply: t.ply, san: t.san, note: 'The decisive mistake.', isRoot: false },
          ];
          chains.push({ terminalMoveId: t.id, chain });
        }
        const g = rv.game;
        const exitMove = g.repertoireExitPly ? rv.moves.find((m) => m.ply === g.repertoireExitPly) : undefined;
        return {
          game: summaryOf(g), startingFen: g.startingFen,
          moves: rv.moves.map((m) => ({
            id: m.id, ply: m.ply, san: m.san, uci: m.uci, side: m.side, fenBefore: m.fenBefore, fenAfter: m.fenAfter,
            ...(m.mistakeTier ? { tier: m.mistakeTier } : {}), timeFlag: m.timeFlag, ...(m.phase ? { phase: m.phase } : {}),
            ...(m.clockRemainingMs !== null ? { clockRemainingMs: m.clockRemainingMs } : {}), isRootCause: m.isRootCause,
          })),
          autopsies: rv.autopsies.map((a) => {
            const m = byId.get(a.gameMoveId);
            return { moveId: a.gameMoveId, ply: m?.ply ?? 0, san: m?.san ?? '', output: { factSheet: a.factSheet, rendered: a.rendered } };
          }),
          rootCauseChains: chains,
          ...(g.repertoireExitBy ? { openingDebrief: { gameId, exitPly: g.repertoireExitPly, deviatedBy: g.repertoireExitBy, ...(exitMove ? { playedSan: exitMove.san } : {}) } } : {}),
        };
      },
      async listGames(limit = 50) { return (await gamesRepo.listRecent(limit)).map(summaryOf); },
      analysePosition: (fen: string, ctx?: ReviewAnalysisContext) => analysePositionImpl(fen, ctx),
    },

    coach: {
      async autopsy(moveId) {
        { const lock = await botLockReason(); if (lock) throw new LiveGameAnalysisBlockedError(lock); }
        const stored = await autopsiesRepo.getByMoveId(moveId);
        if (stored) return { factSheet: stored.factSheet, rendered: stored.rendered };
        const m = await db.get<{ fen_before: string; uci: string; side: 'WHITE' | 'BLACK'; status: string }>(
          'SELECT m.fen_before, m.uci, m.side, g.status FROM game_moves m JOIN games g ON g.id = m.game_id WHERE m.id = ?', [moveId]);
        if (!m) throw new Error('Unknown move');
        if (m.status !== 'COMPLETED') throw new Error('Coaching for this move unlocks after the game ends');
        const out = await coach.autopsy({ fenBefore: m.fen_before, playedUci: m.uci, moverColor: m.side });
        await coach.saveAutopsy(moveId, out);
        return out;
      },
      async sandbox(moveId): Promise<SandboxLine> {
        const out = await services.coach.autopsy(moveId);
        const mv = await movesRepo.listByGame((await db.get<{ game_id: string }>('SELECT game_id FROM game_moves WHERE id = ?', [moveId]))!.game_id);
        const rec = mv.find((x) => x.id === moveId)!;
        const pos = positionFromFen(rec.fenAfter);
        const uciLine: string[] = [];
        for (const san of out.factSheet.refutation_line_san) {
          const mvv = parseSan(pos, san);
          if (!mvv) break;
          uciLine.push(makeUci(mvv));
          pos.play(mvv);
        }
        return { startFen: rec.fenAfter, sanLine: out.factSheet.refutation_line_san.slice(0, uciLine.length), uciLine };
      },
      async reportExplanation(r) {
        const note = JSON.stringify({ note: r.note, moveId: r.moveId ?? null, templateIds: r.templateIds });
        await db.run("INSERT INTO template_events (id, event, note, template_id, content_item_id, created_at) VALUES (?, 'PLAYER_REPORT', ?, ?, ?, ?)",
          [ids.newId(), note, r.templateIds[0] ?? null, r.contentItemId ?? null, time.nowIso()]);
      },
      async pendingReports() {
        return Number((await db.get<{ c: number }>("SELECT COUNT(*) AS c FROM template_events WHERE event = 'PLAYER_REPORT' AND exported_at IS NULL"))?.c ?? 0);
      },
      async exportReports() {
        const r = await collectReports();
        await markReportsExported(r.rows, r.now);
        return { fileName: r.fileName, text: r.text, count: r.count };
      },
    },

    training: trainingSvc,

    lichess: {
      status: lichessStatus,
      isOnline: () => deps.connectivity.isOnline(),
      async liveGameLock() { const reason = await botLockReason(); return { locked: reason !== null, reason }; },
      /**
       * Clears a stuck bot-game lock (M-2 audit). Conservative by design: it lifts only when /api/account/playing says no game
       * is running, or, when that cannot be asked (offline, signed out), when the player explicitly confirms the game is over.
       * Never while Lichess says a game is running, and never while the app is still streaming a live bot game.
       */
      async clearLiveGameLock(opts) {
        if (hasOngoingLichessGame()) return { cleared: false, message: 'A bot game is still in progress in the app. Finish or resign it first.' };
        if (!persistedLock) return { cleared: true, message: 'No game lock is set.' };
        if (await deps.connectivity.isOnline().catch(() => false)) {
          const r = await fetchNowPlaying(queue, getToken);
          if (r.kind === 'playing') return { cleared: false, message: 'Lichess says you are still playing a game. Finish it first.' };
          if (r.kind === 'clear' && lockReleasableByLichess(persistedLock)) { await releasePersistedLock('LICHESS_CONFIRMED'); return { cleared: true, message: 'Lichess confirms no game is running. Analysis is unlocked.' }; }
          if (r.kind === 'clear' && !opts?.confirmedGameOver) return { cleared: false, message: 'The game was only just started, so Lichess may not list it yet. Try again in a minute.' };
        }
        if (!opts?.confirmedGameOver) return { cleared: false, message: 'Lichess could not be asked (offline or signed out). Confirm that your game is over to unlock analysis.' };
        await releasePersistedLock('PLAYER_CONFIRMED');
        return { cleared: true, message: 'Analysis is unlocked because you confirmed the game is over.' };
      },
      async signIn() {
        if (!(await deps.connectivity.isOnline())) throw new Error('Lichess features need internet');
        if (!deps.oauthRedirect) throw new NotImplementedError('lichess.signIn', 'no OAuth redirect handler on this platform');
        oauthConfig.botBridge = await readBotSetting(); // board:play + challenge:write only when bot sparring is on
        const { url } = await oauth.beginSignIn();
        const callback = await deps.oauthRedirect.openAndWait(url);
        await oauth.completeSignIn(callback);
        return lichessStatus();
      },
      async signOut() { await oauth.signOut(); await deps.resetBackgroundSync?.(); return lichessStatus(); },
      async syncGames() {
        const r = await gamesSync.sync();
        await db.run("INSERT INTO audit_log (id, event, detail, created_at) VALUES (?, 'LICHESS_SYNC', ?, ?)",
          [ids.newId(), JSON.stringify({ imported: r.newGameIds.length, skipped: r.skipped, errors: r.errors.length }), time.nowIso()]);
        void runPipeline(() => pipeline.analysePending());
        return { imported: r.newGameIds.length };
      },
      async importPgn(text, opts = {}): Promise<PgnImportSummary> {
        // FR-LICH-05 / M-2: finished games only (importPgn refuses Result "*"); analysis runs after the import, never live.
        { const lock = await botLockReason(); if (lock) throw new LiveGameAnalysisBlockedError(lock); }
        const playerName = opts.playerName?.trim() || (await oauth.getLinkedAccount())?.username || (await profileRepo.get())?.displayName || undefined;
        const r = await importOtbPgn(db, text, { ...(playerName ? { playerName } : {}), ...(opts.playerColor ? { playerColor: opts.playerColor } : {}) }, { ids, time });
        if (r.gameIds.length) void runPipeline(() => pipeline.analysePending());
        return { imported: r.gameIds.length, duplicates: r.duplicates, errors: r.errors, gameIds: r.gameIds };
      },
      bot: {
        availability: botAvailability,
        async challenge(input) {
          const av = await botAvailability();
          if (!av.available) throw new Error(av.reason ?? 'Bot sparring is not available');
          if (botGame?.ongoing) throw new Error('A bot game is already in progress.');
          { const lock = await botLockReason(); if (lock) throw new Error(lock); }
          if (await gamesRepo.getActive()) throw new Error('Finish or resign your current game first.');
          botEnabled = true;
          const color = input.color === 'WHITE' ? 'white' : input.color === 'BLACK' ? 'black' : 'random';
          const startedAtMs = time.nowMs();
          let lockKey: string | null = null;
          let challenged: Awaited<ReturnType<BotBridge['challengeBot']>>;
          try {
            challenged = await bridge!.challengeBot(input.botUsername, {
              initialSec: input.initialSec, incrementSec: input.incrementSec, color,
              // The lock row is written BEFORE the request leaves the phone (a crash after it still leaves a lock).
              beforeSend: async () => { lockKey = await persistBotIntent({ botName: input.botUsername, botId: input.botUsername.toLowerCase(), initialSec: input.initialSec, incrementSec: input.incrementSec, startedAtMs }); },
            });
          } catch (e) {
            // A definite refusal (HTTP 4xx) means no game exists. Anything else (timeout, 5xx, dropped connection) may have
            // started a game: the lock then stays until Lichess or the player confirms.
            if (lockKey && e instanceof LichessHttpError && e.status >= 400 && e.status < 500) await markBotGameEnded({ lichessGameId: '', lockKey }, undefined, 'CHALLENGE_REFUSED');
            else if (lockKey) endChallengePending(lockKey);
            throw e;
          }
          const { challengeId, bot } = challenged;
          await attachBotGameId(lockKey!, challengeId);
          const local: Omit<BotLocal, 'session'> = {
            lichessGameId: challengeId, botName: bot.name ?? input.botUsername, botId: (bot.id ?? input.botUsername).toLowerCase(), moves: [],
            whiteMs: input.initialSec * 1000, blackMs: input.initialSec * 1000, status: 'created', ongoing: true,
            initialSec: input.initialSec, incrementSec: input.incrementSec, startedAtMs, persisted: 0, finalised: false, lockKey: lockKey!,
          };
          const session = await bridge!.startGame(challengeId, {
            onState: (st) => onBotState(st), onEnd: (st) => onBotEnd(st), onConnection: (c) => onBotConnection(c),
            onError: (e) => { if (botGame) { botGame.message = e.message; notifyBot(); } },
          });
          botGame = { ...local, session };
          if (session.lastState) onBotState(session.lastState);
          if (!session.ongoing) { botGame.ongoing = false; await finaliseBotGame(botGame); }
          return botView(botGame);
        },
        async current() { return botGame ? botView(botGame) : null; },
        async move(uci) {
          const b = botGame;
          if (!b || !b.ongoing) throw new Error('No bot game in progress');
          const view = botView(b);
          const turn = view.fen.split(' ')[1] === 'w' ? 'WHITE' : 'BLACK';
          if (view.playerColor !== turn) throw new Error('Wait for the bot to move');
          playUci(view.fen, uci); // legality (throws on an illegal move)
          const next = [...b.moves, uci];
          await bridge!.sendMove(b.session, uci, () => persistBotMoves(b, next));
          b.moves = next;
          notifyBot();
          return botView(b);
        },
        async resign() {
          const b = botGame;
          if (!b || !b.ongoing) throw new Error('No bot game in progress');
          await bridge!.resign(b.session);
          return botView(b);
        },
        subscribe(cb) { botListeners.add(cb); return () => { botListeners.delete(cb); }; },
      },
      studies: {
        async pushGame(gameId, studyId) {
          await requireLichessOnline();
          const g = await gamesRepo.getById(gameId);
          if (!g || g.status !== 'COMPLETED') throw new Error('Only a finished game can be sent to a study.');
          const pgn = await exportGamePgn(db, gameId);
          const chapterId = await studies.pushGamePgn(studyId, pgn, `${g.opponentName} ${g.startedAt.slice(0, 10)}`, g.playerColor === 'WHITE' ? 'white' : 'black');
          return { chapterId };
        },
        async status(arsenalId, studyId) {
          await requireLichessOnline();
          const st = await studies.getSyncStatus(arsenalId, studyId);
          return studyView(arsenalId, studyId, st.state);
        },
        async push(arsenalId, studyId, force) {
          await requireLichessOnline();
          try {
            const r = await studies.pushRepertoire(arsenalId, studyId, { force: !!force });
            return { ...studyView(arsenalId, studyId, r.state), message: r.pushed ? 'Arsenal pushed to the Lichess study.' : STUDY_MESSAGE.IN_SYNC };
          } catch (e) {
            if (e instanceof StudySyncConflictError) return studyView(arsenalId, studyId, e.state);
            throw e;
          }
        },
        async pull(arsenalId, studyId, takeRemote) {
          await requireLichessOnline();
          const st = await studies.pullStudy(arsenalId, studyId);
          if (st.state === 'IN_SYNC') return studyView(arsenalId, studyId, 'IN_SYNC');
          if (!st.canApply && !takeRemote) return studyView(arsenalId, studyId, st.state);
          const r = await training.repertoire.importPgn(arsenalId, st.remotePgn);
          const ver = (await db.get<{ version: number }>('SELECT version FROM repertoires WHERE id = ?', [arsenalId]))?.version ?? r.version;
          await studies.confirmPull(arsenalId, studyId, st.remoteHash, ver);
          return { ...studyView(arsenalId, studyId, 'IN_SYNC'),
            message: st.state === 'CONFLICT' ? 'Lichess lines merged into your arsenal. Push to send your own extra lines to the study.' : `Pulled from Lichess (${r.nodesAdded} new moves).` };
        },
      },
    },

    plans: plansSvc,
    analytics: analyticsSvc,

    backup: backupSvc,

    settings: {
      get: readSettings,
      async update(patch) {
        const cur = await readSettings();
        const next = { ...cur, ...patch };
        const prof = await profileRepo.get();
        const ui = { theme: next.theme, fadingBoardDefault: next.fadingBoardDefault, backupReminderWeekly: next.backupReminderWeekly, keepAwake: next.keepAwake, botSparring: next.botSparring, boardTheme: next.boardTheme, pieceTheme: next.pieceTheme };
        await profileRepo.updateSettings({
          ...(prof?.settings ?? {}), touch_move_strict: next.touchMoveDefault,
          shock_injection_rate: Math.max(0, Math.min(50, next.shockPct)) / 100, ui,
        }, time.nowIso());
        // FR-DATA-02: switching the weekly backup reminder on / off re-plans the notification (the OS permission is asked
        // only when the player turns it ON).
        if (patch.backupReminderWeekly !== undefined && patch.backupReminderWeekly !== cur.backupReminderWeekly) await syncReminders(patch.backupReminderWeekly);
        return readSettings();
      },
      async engineStatus() {
        return {
          primary: engine.impl, nativeOk: nativeConfigured && engine.currentImpl !== 'STOCKFISH_WASM' && engine.failovers === 0,
          wasmFallbackActive: engineFallback(), lc0Enabled: budgets?.lc0Enabled ?? false, lc0Mode: budgets?.lc0Enabled ? 'AUTO' : 'OFF',
          ...(budgets?.benchmarkNps !== undefined ? { benchmarkNps: budgets.benchmarkNps } : {}), ...(budgets ? { measuredAt: budgets.measuredAt } : {}),
        };
      },
      async licences() {
        return {
          app: { name: 'Chess Instinct', licence: 'GPL-3.0-or-later' },
          sourceUrl: 'https://github.com/ahilsakthi/Chess-Instinct',
          thirdParty: [
            { name: 'Stockfish', licence: 'GPL-3.0' }, { name: 'stockfish.js (WASM)', licence: 'GPL-3.0' },
            { name: 'chessground', licence: 'GPL-3.0-or-later' }, { name: 'chessops', licence: 'GPL-3.0-or-later' },
            { name: 'sql.js', licence: 'MIT' }, { name: 'Capacitor', licence: 'MIT' }, { name: '@capacitor-community/sqlite', licence: 'MIT' },
            { name: 'React', licence: 'MIT' }, { name: 'zustand', licence: 'MIT' }, { name: 'ts-fsrs', licence: 'MIT' },
            { name: 'Lichess puzzle database', licence: 'CC0' },
          ],
        };
      },
    },
  };

  const files: RealServicesHandle['files'] = {
    async exportBackup() {
      try {
        const f = await backupSvc.export();
        return await handOff(f.bytes, f.fileName, 'saveAs', 'application/octet-stream');
      } catch (e) { return { ok: false, via: 'saveAs', fileName: '', error: e instanceof Error ? e.message : String(e) }; }
    },
    async exportSelfReport(format) {
      try {
        const r = await services.analytics.selfReport(format);
        return await handOff(typeof r.data === 'string' ? textBytes(r.data) : r.data, r.fileName, 'share', r.mime);
      } catch (e) { return { ok: false, via: 'share', fileName: '', error: e instanceof Error ? e.message : String(e) }; }
    },
    async exportGamePgn(gameId) {
      try {
        const g = await gamesRepo.getById(gameId);
        if (!g || g.status !== 'COMPLETED') return { ok: false, via: 'share', fileName: '', error: 'Only a finished game can be exported.' };
        const pgn = await exportGamePgn(db, gameId);
        return await handOff(textBytes(pgn), `game-${g.startedAt.slice(0, 10)}-${gameId.replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || 'game'}.pgn`, 'share', 'application/x-chess-pgn');
      } catch (e) { return { ok: false, via: 'share', fileName: '', error: e instanceof Error ? e.message : String(e) }; }
    },
    async exportExplanationReports() {
      const r = await collectReports();
      if (r.count === 0) return { ok: false, via: 'share', fileName: r.fileName, count: 0, error: 'There are no new explanation reports to share.' };
      const out = await handOff(textBytes(r.text), r.fileName, 'share', 'text/markdown');
      if (out.ok) await markReportsExported(r.rows, r.now); // only a confirmed hand-off consumes the reports
      return { ...out, count: r.count };
    },
  };

  // ---- in-app update (D-26): mandatory when online and idle, never during a game, never needed to play offline ----
  let updateOffer: Extract<UpdateCheckResult, { available: true }> | null = null;
  let updateRunning = false;
  let updateGeneration = 0;
  let unsubscribeUpdate: (() => void) | null = null;
  const appUpdate: AppUpdateService | undefined = deps.updater && deps.updater.available() ? ((u: AppUpdater): AppUpdateService => ({
    async check() {
      try {
        const installed = await u.installedVersion();
        const r = await checkForUpdate(deps.http, installed);
        updateOffer = r.status === 'available' ? r : null;
        // The release needs a newer Android than this phone has: no gate, just one plain line the person can dismiss.
        if (r.status === 'needs-newer-android') return { gate: 'NONE', androidNotice: { requiredSdk: r.requiredSdk, deviceSdk: r.deviceSdk } };
        if (!updateOffer) return { gate: 'NONE' };
        const online = await deps.connectivity.isOnline().catch(() => false);
        // Game state is read AFTER the network calls so a game started meanwhile is seen.
        const gameActive = !!(await gamesRepo.getActive()) || !!botGame?.ongoing;
        const botLockActive = (await botLockReason().catch(() => 'unknown')) !== null;
        const gate = shouldBlockForUpdate({ available: true, online, gameActive, botLockActive, androidTooOld: false });
        return { gate, versionName: updateOffer.versionName, notes: updateOffer.notes, ...(updateOffer.size ? { sizeMb: Math.max(1, Math.round(updateOffer.size / 1_048_576)) } : {}) };
      } catch { return { gate: 'NONE' }; }
    },
    async needsInstallPermission() { try { return !(await u.canInstall()); } catch { return false; } },
    async openInstallPermission() { await u.openInstallSettings(); },
    async start(onPhase) {
      const fail = (message: string) => onPhase({ phase: 'FAILED', message });
      const offer = updateOffer;
      if (!offer) return fail('No update is ready. Please try again.');
      // A second start (the "Show it again" button) replaces any earlier hand-off instead of being ignored.
      updateGeneration += 1;
      const generation = updateGeneration;
      unsubscribeUpdate?.(); unsubscribeUpdate = null;
      updateRunning = true;
      let ended = false;
      const finish = () => { ended = true; if (generation !== updateGeneration) return; updateRunning = false; unsubscribeUpdate?.(); unsubscribeUpdate = null; };
      try {
        onPhase({ phase: 'DOWNLOADING', fraction: null });
        await u.download({ apkUrl: offer.apkUrl, sha256: offer.sha256, size: offer.size }, (p) => {
          onPhase({ phase: 'DOWNLOADING', fraction: p.total > 0 ? Math.min(1, p.received / p.total) : null });
        });
        const off = await u.install((r) => {
          if (generation !== updateGeneration) return;
          if (r.status === 'pending_user_action') onPhase({ phase: 'CONFIRM' });
          else if (r.status === 'success') { finish(); onPhase({ phase: 'DONE' }); }
          else if (r.status === 'aborted') { finish(); onPhase({ phase: 'CANCELLED' }); }
          else { finish(); fail('Android could not install this update. Please try again in a moment.'); }
        });
        if (generation === updateGeneration && !ended) { unsubscribeUpdate = off; onPhase({ phase: 'CONFIRM' }); } else off();
      } catch (e) {
        finish();
        const code = (e as { code?: string } | null)?.code;
        if (code === 'CANCELLED') onPhase({ phase: 'CANCELLED' });
        else if (code === 'HASH_MISMATCH') fail('The download was damaged, so it was not installed. Please try again.');
        else if (code === 'NETWORK_ERROR') fail('The download stopped. Check your internet and try again.');
        else fail('The update could not be installed. Please try again.');
      }
    },
    async cancel() { try { await u.cancelDownload(); } catch { /* nothing to cancel */ } },
  }))(deps.updater) : undefined;
  if (appUpdate) Object.assign(services, { appUpdate });

  const puzzlePackApi = { progress: () => packProgress, subscribe(cb: (p: PuzzlePackProgress) => void) { packListeners.add(cb); return () => { packListeners.delete(cb); }; } };
  Object.assign(services, { files, puzzlePack: puzzlePackApi, syncReminders });
  return {
    services: services as AppServices & NativeServiceExtras,
    core: { games, coach, training, pipeline, backup, lichessQueue: queue, gamesSync },
    files,
    puzzlePack: puzzlePackApi,
    syncReminders,
    extras: {
      analytics: analyticsSvc,
      novelty: { start: (root) => novelty.start(root), status: () => novelty.status(), cancel: () => novelty.cancel() },
      gameService: { analysePosition: (fen, ctx) => analysePositionImpl(fen, ctx) },
      backup: { deleteAllData: (opts) => backupSvc.deleteAllData(opts) },
    },
    async idle() { while (pending.size) await Promise.all([...pending]); },
    dispose() {
      setLive(null); stopLifecycle?.();
      bridge?.dispose(); bg.dispose();
      void Promise.resolve(deps.closeStreams?.()).catch(() => undefined);
    },
  };
}
