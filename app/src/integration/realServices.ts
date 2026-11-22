// Real AppServices: composes the on-device modules (DATA, ENGINE, COACH, TRAINING, LICHESS) behind the UI contract
// (app/src/ui/services.ts). Capacitor-free: every platform capability is injected (see nativeBootstrap.ts for the
// Android wiring, app/tests/integration for the sql.js + Node-engine wiring). Where a UI method has no real backend yet
// it throws NotImplementedError with a clear message — it never returns fake data.
import { parseSan } from 'chessops/san';
import { makeUci } from 'chessops/util';
import type { Connectivity, Db, HttpClient, IdSource, NdjsonStreamClient, SecretStore, TimeSource } from '../shared/platform';
import { cryptoIds, systemTime } from '../shared/platform';
import type { AutomaticEnd, ClaimableDraw } from '../shared/ports';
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
  BotBridge, LichessCloudEval, LichessExplorer, LichessGamesSync, LichessOAuth, LichessQueue, LichessStudies, LichessTablebase,
  LiveGameAnalysisBlockedError, StudySyncConflictError, assertNoAnalysisForLiveHumanGames, fetchUserGamesPgn, hasOngoingLichessGame,
  type BotGameSession, type BotGameState, type LichessGameJson, type Scheduler, type SyncState,
} from '../lichess';
import type {
  AppServices, AppSettings, BotGameView, CoachingPause, CreateGameOptions, GameResult, GameSummary, InterruptionReason, LichessStatus, LiveGameView,
  ReviewView, RootCauseLink, SandboxLine, StudySyncView,
} from '../ui/services';
import { seedContent as seedShippedContent } from '../data/seedContent';
import { recordSparringMetrics } from '../domain/endgames';
import { lineTestBookMove, lineTestFor, recordLineTest } from '../domain/openingsLab';
import { uciLineToSan } from '../domain/featureExtractor';
import { playUci } from '../domain/drawRules';
import { createRealTraining, createRealPlans, createRealAnalytics } from './realTraining';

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
  /** Background Lichess import hand-off (platform/syncStaging.drainStagedGames). */
  drainStagedGames?: (ingest: (line: string) => Promise<void>) => Promise<unknown>;
  resetBackgroundSync?: () => Promise<void>;
  /** Foreground-service progress notification for long analysis. */
  notifier?: { start(p: { title?: string; text?: string; progress?: number; total?: number }): Promise<boolean>; update(p: { progress?: number; total?: number; text?: string }): Promise<void>; stop(): Promise<void> };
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
}

export interface RealServicesHandle {
  services: AppServices;
  core: {
    games: CoreGameService; coach: CoreCoachService; training: CoreTraining; pipeline: AnalysisPipeline; backup: CoreBackupService;
    lichessQueue: LichessQueue; gamesSync: LichessGamesSync;
  };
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
  try { await seed(db); } catch { /* content stays empty; training screens show "no exercises" rather than failing start-up */ }

  // ---------------------------------------------------------------- Lichess (single global queue)
  const queue = new LichessQueue({ http: deps.http, connectivity: deps.connectivity, time, ...(deps.scheduler ? { scheduler: deps.scheduler } : {}) });
  const oauthConfig = { clientId: deps.lichessClientId ?? 'grandmaster-forge', redirectUri: deps.oauthRedirect?.redirectUri ?? 'grandmasterforge://oauth/callback', botBridge: false };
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

  const coach = new CoreCoachService({ analysis: engine, db, ids, depth: budgets?.perMode.COACH_LIVE?.depth ?? 16 });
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

  const pipeline = new AnalysisPipeline({
    db, analysis: engine, coach, journal: training.journal, debrief: training.openings, time, ids,
    budget: analysisLimits, cloud, isOnline: () => deps.connectivity.isOnline(),
    progress: deps.notifier ? ({ done, total }) => deps.notifier!.update({ progress: done, total, text: 'Analysing your game' }) : undefined,
  });
  const runPipeline = (fn: () => Promise<unknown>) => track((async () => {
    const started = deps.notifier ? await deps.notifier.start({ title: 'Grandmaster Forge', text: 'Analysing your game' }).catch(() => false) : false;
    try { await fn(); } finally { if (started) await deps.notifier!.stop().catch(() => undefined); }
  })());

  const onGameCompleted = async (gameId: string) => {
    const g = await gamesRepo.getById(gameId);
    if (g?.source === 'IN_APP_ENDGAME') { try { await recordSparringMetrics(db, gameId); } catch { /* metrics are best-effort */ } }
    if (g?.source === 'IN_APP_CALIBRATION') {
      const run = await db.get<{ id: string }>('SELECT id FROM calibration_runs WHERE completed_at IS NULL ORDER BY rowid DESC LIMIT 1');
      if (run) await cal.recordAssessmentGame(db, run.id, gameId);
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
      shockPct: Math.round((rate <= 1 ? rate * 100 : rate)), backupReminderWeekly: ui.backupReminderWeekly ?? true, keepAwake: ui.keepAwake ?? true,
      botSparring: ui.botSparring ?? false,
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

  /** Invariant 5 + FR-LICH-09: no engine output while any live game (in-app tournament game or Lichess bot game) runs. */
  const assertNoLiveGame = async (what: string, opts: { allowEndgameGameId?: string } = {}) => {
    assertNoAnalysisForLiveHumanGames(botGame?.session ?? null);
    if (hasOngoingLichessGame()) throw new LiveGameAnalysisBlockedError('bot game in progress');
    const active = await gamesRepo.getActive();
    if (active && !(opts.allowEndgameGameId && active.id === opts.allowEndgameGameId && active.source === 'IN_APP_ENDGAME')) {
      throw new Error(`${what} is locked while a game is in progress (fair play)`);
    }
  };

  // ---------------------------------------------------------------- Lichess bot sparring (FR-LICH-09)
  interface BotLocal {
    session: BotGameSession; lichessGameId: string; botName: string; botId: string; moves: string[]; whiteMs: number; blackMs: number; status: string;
    ongoing: boolean; winner?: 'white' | 'black'; message?: string; initialSec: number; incrementSec: number; startedAtMs: number; persisted: number; finalised: boolean;
  }
  let botGame: BotLocal | null = null;
  const botListeners = new Set<(v: BotGameView) => void>();
  const readBotSetting = async () => (await readSettings()).botSparring;
  let botEnabled = false;
  const bridge = deps.stream ? new BotBridge({ queue, stream: deps.stream, db, getToken, get enabled() { return botEnabled; } }) : null;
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
    void persistBotMoves(b, st.moves).then(notifyBot, notifyBot);
  };
  const onBotEnd = (st: BotGameState) => {
    const b = botGame;
    if (!b) return;
    b.ongoing = false;
    onBotState(st);
    void persistBotMoves(b, st.moves).then(() => finaliseBotGame(b)).then(notifyBot, notifyBot);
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

  // ---------------------------------------------------------------- AppServices
  const services: AppServices = {
    gameService: {
      async createGame(o: CreateGameOptions) {
        if (hasOngoingLichessGame()) throw new Error('Finish your Lichess bot game first.');
        let cap = o.engineStrengthCap;
        if (o.mode === 'CALIBRATION' && cap === undefined) cap = await cal.currentRating(db);
        pendingLineTestId = o.mode === 'LINE_TEST' && o.lineTestId ? o.lineTestId : null;
        const r = await games.createGame({
          mode: o.mode, engineProfile: o.engineProfile, ...(cap !== undefined ? { engineStrengthCap: cap } : {}), playerColor: o.playerColor,
          timeControl: o.timeControl, ...(o.startingFen ? { startingFen: o.startingFen } : {}),
          opponentName: PROFILE_NAME[o.engineProfile] + (engine.impl === 'STOCKFISH_WASM' && nativeConfigured ? ' (backup engine)' : ''),
          playerRatingAtStart: await cal.currentRating(db),
        });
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
      async pause(gameId, reason: InterruptionReason) { await games.onAppPause(reason); return liveView(gameId); },
      async resume(gameId) {
        let v = await games.onAppResume();
        if (v && v.gameId === gameId && v.coachingHold) v = await games.resumeAfterCoaching(gameId);
        if (v && v.gameId === gameId && v.awaitingEngine && !v.paused) await games.continueEngineTurn(gameId);
        return trackLive(await liveView(gameId));
      },
      async getReview(gameId): Promise<ReviewView> {
        if (hasOngoingLichessGame()) throw new LiveGameAnalysisBlockedError('bot game in progress'); // FR-LICH-09: review unlocks after it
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
      async analysePosition(fen): Promise<PvLine[]> {
        await assertNoLiveGame('Engine analysis');
        return (await engine.analyse(fen, { ...analysisLimits(), multiPv: 3 })).lines;
      },
    },

    coach: {
      async autopsy(moveId) {
        if (hasOngoingLichessGame()) throw new LiveGameAnalysisBlockedError('bot game in progress');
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
        const rows = await db.all<{ id: string; note: string | null; template_id: string | null; content_item_id: string | null; created_at: string }>(
          "SELECT id, note, template_id, content_item_id, created_at FROM template_events WHERE event = 'PLAYER_REPORT' AND exported_at IS NULL ORDER BY created_at");
        const lines = rows.map((r) => {
          let n: { note?: string; moveId?: string | null; templateIds?: string[] } = {};
          try { n = JSON.parse(r.note ?? '{}') as typeof n; } catch { n = { note: r.note ?? '' }; }
          return `- ${r.created_at} templates=${(n.templateIds ?? [r.template_id]).filter(Boolean).join(',') || '-'} content=${r.content_item_id ?? '-'} move=${n.moveId ?? '-'} note=${(n.note ?? '').replace(/\s+/g, ' ')}`;
        });
        const now = time.nowIso();
        await db.transaction(async () => { for (const r of rows) await db.run('UPDATE template_events SET exported_at = ? WHERE id = ?', [now, r.id]); });
        return { fileName: `explanation-reports-${now.slice(0, 10)}.md`, text: ['# Grandmaster Forge — explanation reports', '', ...lines].join('\n'), count: rows.length };
      },
    },

    training: createRealTraining({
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
    }),

    lichess: {
      status: lichessStatus,
      isOnline: () => deps.connectivity.isOnline(),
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
      bot: {
        availability: botAvailability,
        async challenge(input) {
          const av = await botAvailability();
          if (!av.available) throw new Error(av.reason ?? 'Bot sparring is not available');
          if (botGame?.ongoing) throw new Error('A bot game is already in progress.');
          if (await gamesRepo.getActive()) throw new Error('Finish or resign your current game first.');
          botEnabled = true;
          const color = input.color === 'WHITE' ? 'white' : input.color === 'BLACK' ? 'black' : 'random';
          const { challengeId, bot } = await bridge!.challengeBot(input.botUsername, { initialSec: input.initialSec, incrementSec: input.incrementSec, color });
          const local: Omit<BotLocal, 'session'> = {
            lichessGameId: challengeId, botName: bot.name ?? input.botUsername, botId: (bot.id ?? input.botUsername).toLowerCase(), moves: [],
            whiteMs: input.initialSec * 1000, blackMs: input.initialSec * 1000, status: 'created', ongoing: true,
            initialSec: input.initialSec, incrementSec: input.incrementSec, startedAtMs: time.nowMs(), persisted: 0, finalised: false,
          };
          const session = await bridge!.startGame(challengeId, {
            onState: (st) => onBotState(st), onEnd: (st) => onBotEnd(st),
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

    plans: createRealPlans({ db, time, ids, training }),
    analytics: createRealAnalytics({ db, time, training, notImplemented: (m, why) => new NotImplementedError(m, why) }),

    backup: {
      async export() {
        try {
          const f = await backup.exportBackup();
          return { fileName: `grandmaster-forge-${f.manifest.createdAt.slice(0, 10)}.gfbak`, bytes: f.bytes };
        } catch (e) {
          if (e instanceof BackupError) throw new Error(e.message);
          throw e;
        }
      },
      async restore(file) {
        try {
          const r = await backup.restoreBackup(file);
          try { await seed(db); } catch { /* an older backup keeps its own content rows */ }
          budgets = validBudgets((await profileRepo.get())?.deviceBudgets);
          await refreshOrchestrator();
          const active = await games.getActiveGame();
          setLive(active?.gameId ?? null);
          return { ok: true, message: `Backup restored (${r.tableCounts.games ?? 0} games).` };
        } catch (e) {
          return { ok: false, message: e instanceof Error ? e.message : String(e) };
        }
      },
      async deleteAllData() {
        setLive(null);
        try { await oauth.signOut(); } catch { /* offline: the token is still erased below */ }
        await backup.deleteAllData(deps.secrets);
        await deps.secrets.clearAll?.();
        await deps.resetBackgroundSync?.();
        touchMove.clear();
        budgets = undefined;
        await cal.ensureProfile(db, time);
        await training.readiness.seedDefaults();
        await seed(db); // FR-DATA-03 empties shipped tables too: put the verified content back
        await refreshOrchestrator();
      },
    },

    settings: {
      get: readSettings,
      async update(patch) {
        const cur = await readSettings();
        const next = { ...cur, ...patch };
        const prof = await profileRepo.get();
        const ui = { theme: next.theme, fadingBoardDefault: next.fadingBoardDefault, backupReminderWeekly: next.backupReminderWeekly, keepAwake: next.keepAwake, botSparring: next.botSparring };
        await profileRepo.updateSettings({
          ...(prof?.settings ?? {}), touch_move_strict: next.touchMoveDefault,
          shock_injection_rate: Math.max(0, Math.min(50, next.shockPct)) / 100, ui,
        }, time.nowIso());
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
          app: { name: 'Grandmaster Forge', licence: 'GPL-3.0-or-later' },
          sourceUrl: 'https://github.com/ahilsakthi/grandmaster-forge',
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

  return {
    services,
    core: { games, coach, training, pipeline, backup, lichessQueue: queue, gamesSync },
    async idle() { while (pending.size) await Promise.all([...pending]); },
    dispose() { setLive(null); stopLifecycle?.(); },
  };
}
