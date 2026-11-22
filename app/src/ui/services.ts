// UI-facing service contract (mirrors BRD §5.1). The integrator wires real services
// (gameService, coachService, trainingServices, lichess, backup …) behind this interface.
// Only shared types are used here so this file never depends on other workstreams' code.
import type {
  AutopsyOutput, ClaimableDraw, AutomaticEnd,
} from '../shared/ports';
import type {
  BoardArrow, ClockState, Color, DeviceBudgets, EngineImpl, EngineProfile, GameMode, GameSource, MistakeTier, Phase, PvLine,
  TimeControl, TimeFlag,
} from '../shared/types';

// ---------------------------------------------------------------- games
export type GameStatus = 'ACTIVE' | 'COMPLETED' | 'ABORTED_SYSTEM';
export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*';
export type InterruptionReason = 'BACKGROUNDED' | 'APP_KILLED' | 'CRASH' | 'SCREEN_OFF';

export interface CreateGameOptions {
  mode: GameMode;
  engineProfile: EngineProfile;
  engineStrengthCap?: number;
  playerColor: Color;
  timeControl: TimeControl;
  startingFen?: string;
  touchMoveStrict?: boolean;
}

export interface MoveView { ply: number; san: string; uci: string; side: Color; }

/** Everything the live board needs. Never contains eval / lines / hints (Invariant 2, FR-RULE-04). */
export interface LiveGameView {
  id: string;
  mode: GameMode;
  engineProfile: EngineProfile;
  engineImpl: EngineImpl;
  engineStrengthCap?: number;
  playerColor: Color;
  startingFen: string;
  fen: string;
  moves: MoveView[];
  clock: ClockState;
  timeControl: TimeControl;
  status: GameStatus;
  result: GameResult;
  terminationReason?: string;
  /** Draw claims that are legal right now (FR-END-05). The claim button shows only when non-empty. */
  claimable: ClaimableDraw[];
  automaticEnd: AutomaticEnd | null;
  touchMoveStrict: boolean;
  /** True when the native engine crashed and the WASM fallback took over (§6.1.5). */
  engineFallback: boolean;
  opponentName: string;
  /** COACHING: the clock is frozen while the autopsy overlay is shown; `resume()` restarts it. */
  coachingHold?: boolean;
}

/** COACHING mode pause payload (§6.1.2). */
export interface CoachingPause {
  moveId: string;
  fenBefore: string;
  /** Position right after the flagged player move (the committed, blundered FEN). */
  fenAfter: string;
  autopsy: AutopsyOutput;
}

export interface CommitMoveInput { gameId: string; uci: string; clientMoveId: string; clientTimeSpentMs: number; }
export interface CommitMoveResult { game: LiveGameView; coaching?: CoachingPause; }

export interface GameSummary {
  /** null for imported games (Lichess / OTB), which have no in-app mode; see `source`. */
  id: string; mode: GameMode | null; source?: GameSource; engineProfile: EngineProfile; playerColor: Color; opponentName: string;
  result: GameResult; status: GameStatus; startedAt: string; completedAt?: string;
  openingName?: string; analysisStatus: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
}

export interface ReviewMove extends MoveView {
  id: string;
  fenBefore: string;
  fenAfter: string;
  tier?: MistakeTier;
  timeFlag?: TimeFlag;
  phase?: Phase;
  clockRemainingMs?: number;
  isRootCause?: boolean;
  /** Engine lines for the position before this move (review only — game is COMPLETED). */
  engineLines?: PvLine[];
}

export interface AutopsyCardData { moveId: string; ply: number; san: string; output: AutopsyOutput; }

export interface RootCauseLink { moveId: string; ply: number; san: string; note: string; isRoot: boolean; }

export interface ReviewView {
  game: GameSummary;
  startingFen: string;
  moves: ReviewMove[];
  autopsies: AutopsyCardData[];
  rootCauseChains: { terminalMoveId: string; chain: RootCauseLink[] }[];
  openingDebrief?: OpeningDebrief;
}

export interface GameService {
  createGame(opts: CreateGameOptions): Promise<LiveGameView>;
  getActiveGame(): Promise<LiveGameView | null>;
  commitMove(input: CommitMoveInput): Promise<CommitMoveResult>;
  claimDraw(gameId: string, rule: ClaimableDraw): Promise<LiveGameView>;
  resign(gameId: string): Promise<LiveGameView>;
  /** D-17: freeze clocks + log interruption. */
  pause(gameId: string, reason: InterruptionReason): Promise<LiveGameView>;
  /** D-17: restart the side-to-move clock (also ends a COACHING autopsy hold). */
  resume(gameId: string): Promise<LiveGameView>;
  /** Rejects unless the game is COMPLETED (FR-RULE-05). */
  getReview(gameId: string): Promise<ReviewView>;
  listGames(limit?: number): Promise<GameSummary[]>;
  /** Engine lines for review analysis of arbitrary positions (only for completed games / local copies). */
  analysePosition(fen: string): Promise<PvLine[]>;
}

// ---------------------------------------------------------------- coach
export interface SandboxLine { startFen: string; sanLine: string[]; uciLine: string[]; }
export interface ExplanationReport { moveId?: string; templateIds: string[]; note: string; contentItemId?: string; }

export interface CoachService {
  autopsy(moveId: string): Promise<AutopsyOutput>;
  /** Read-only refutation stepper (FR-COACH-07). */
  sandbox(moveId: string): Promise<SandboxLine>;
  /** Writes a PLAYER_REPORT template_event (FR-MID-08, §3.10). */
  reportExplanation(report: ExplanationReport): Promise<void>;
  /** Number of reports not yet exported. */
  pendingReports(): Promise<number>;
  /** Produces a shareable text file of reports and marks them exported. */
  exportReports(): Promise<{ fileName: string; text: string; count: number }>;
}

// ---------------------------------------------------------------- training
export type ArsenalType = 'CLASSICAL_PRIMARY' | 'SHARP_MUST_WIN' | 'BULLETPROOF_SOLID' | 'SURPRISE_SIDELINE';
export type Coverage = 'WHITE_ALL' | 'BLACK_VS_E4' | 'BLACK_VS_D4_C4_NF3';

export interface ArsenalSummary {
  id: string; name: string; color: Color; coverage: Coverage; arsenalType: ArsenalType;
  lineCount: number; retentionPct: number | null; dueCount: number; version: number;
}

export interface SrsCard {
  nodeId: string; arsenalId: string; fen: string; playerColor: Color; moveNumber: number;
  briefing?: string; isShock?: boolean; firstTime?: boolean;
}
export interface SrsSession { cards: SrsCard[]; shockPct: number; }
export interface SrsReviewResult { correct: boolean; expectedSan: string; explanation?: string; requeued: boolean; offerBridgeFen?: string; }

export interface OpeningDebrief {
  gameId: string; exitPly: number | null; deviatedBy: 'PLAYER' | 'OPPONENT' | 'NONE';
  playedSan?: string; bookSan?: string; idea?: string;
}

export interface NoveltyLine { sanLine: string[]; evalCp: number; scorePct: number; games: number; }
export interface Dossier { id: string; opponentName: string; summary: string[]; drillCount: number; minutes: number; }

export interface MiddlegameExercise {
  id: string; kind: 'PILLAR' | 'BLIND' | 'SOLITAIRE' | 'ONLY_MOVE' | 'STRUCTURE';
  title: string; fen: string; prompt: string; playerColor: Color; pillar?: string; plies?: number;
}
export interface ExerciseResult { correct: boolean; expectedSan: string; explanation: string; }

export interface Puzzle { id: string; fen: string; rating: number; themes: string[]; playerColor: Color; blind?: boolean; }
export interface PuzzleResult { correct: boolean; solutionSan: string[]; newRating?: number; }

export interface WoodpeckerState {
  setId: string | null; size: number; cycle: number; cycleDays: number; solved: number;
  cooldownUntil: string | null; locked: boolean; overrideAllowed: boolean;
}

export interface JournalItem {
  id: string; fen: string; playerColor: Color; theme: string; phase: Phase; tier: MistakeTier;
  streak: number; dueAt: string; sourceGameId?: string;
}

export interface EndgamePosition {
  id: string; title: string; fen: string; playerColor: Color; goal: 'WIN' | 'DRAW';
  verification: 'TABLEBASE' | 'ENGINE' | 'LITERATURE'; pieces: number;
}
export interface TablebaseProbe { wdl: number; dtz: number | null; category: string; bestSan: string[]; }

export interface CalibrationStatus {
  benchmarkDone: boolean;
  budgets?: DeviceBudgets;
  assessmentGamesPlayed: number;
  assessmentGamesRequired: number;
  puzzleTestDone: boolean;
  calibratedRating: number | null;
  puzzleRating: number | null;
  baselineStartedAt: string | null;
  seedRating: number;
}

export interface TrainingServices {
  calibration: {
    status(): Promise<CalibrationStatus>;
    runBenchmark(): Promise<DeviceBudgets>;
    start(type: 'INITIAL' | 'MONTHLY'): Promise<CalibrationStatus>;
    puzzleTest(): Promise<Puzzle[]>;
    submitPuzzleTest(answers: { puzzleId: string; uci: string; timeMs: number }[]): Promise<CalibrationStatus>;
    complete(): Promise<CalibrationStatus>;
  };
  repertoire: {
    list(): Promise<ArsenalSummary[]>;
    importPgn(arsenalId: string, pgn: string): Promise<ArsenalSummary>;
  };
  srs: {
    buildSession(): Promise<SrsSession>;
    review(nodeId: string, playedUci: string): Promise<SrsReviewResult>;
  };
  openings: {
    debriefs(): Promise<OpeningDebrief[]>;
    lineTestOptions(): Promise<{ lineId: string; name: string; startingFen: string; playerColor: Color }[]>;
    noveltyScan(ecoRoot: string): Promise<NoveltyLine[]>;
  };
  scouting: { buildDossier(input: { opponentName: string; lichessUsername?: string; pgnText?: string }): Promise<Dossier>; };
  middlegame: {
    list(kind: MiddlegameExercise['kind'], pillar?: string): Promise<MiddlegameExercise[]>;
    submit(exerciseId: string, answer: { uciLine: string[]; plan?: string }): Promise<ExerciseResult>;
    pillars(): Promise<{ id: string; name: string; plain: string; done: number; total: number }[]>;
  };
  tactics: {
    nextPuzzle(mode: 'LADDER' | 'WARMUP' | 'FAILED'): Promise<Puzzle | null>;
    submit(puzzleId: string, uciLine: string[], timeMs: number): Promise<PuzzleResult>;
    rating(): Promise<number>;
    failedPuzzles(): Promise<Puzzle[]>;
  };
  woodpecker: {
    state(): Promise<WoodpeckerState>;
    createSet(size: number): Promise<WoodpeckerState>;
    startCycle(override?: boolean): Promise<WoodpeckerState>;
  };
  journal: {
    due(): Promise<JournalItem[]>;
    submit(itemId: string, uci: string): Promise<{ correct: boolean; streak: number; graduated: boolean; bestSan: string }>;
  };
  endgames: {
    curriculum(): Promise<EndgamePosition[]>;
    /** null when offline (Syzygy torture needs internet for new positions). */
    probe(fen: string): Promise<TablebaseProbe | null>;
    decompositionNext(): Promise<EndgamePosition | null>;
  };
}

// ---------------------------------------------------------------- lichess
export interface LichessStatus { signedIn: boolean; username: string | null; online: boolean; lastSyncAt: string | null; }
export interface LichessService {
  status(): Promise<LichessStatus>;
  isOnline(): Promise<boolean>;
  signIn(): Promise<LichessStatus>;
  /** Also erases the Keystore token. */
  signOut(): Promise<LichessStatus>;
  syncGames(): Promise<{ imported: number }>;
}

// ---------------------------------------------------------------- plans
export type SessionStepKind = 'WARMUP' | 'FOCUS' | 'SPARRING' | 'REVIEW';
export interface SessionStep { kind: SessionStepKind; title: string; minutes: number; done: boolean; target: RouteName; }
export interface TodayPlan { date: string; steps: SessionStep[]; focus: string; restDay: boolean; }
export interface WeekPlan { days: { date: string; label: string; focus: string; minutes: number; done: boolean }[]; weights: Record<string, number>; }
export interface Tournament { name: string; date: string; daysLeft: number; phase: 'BUILD' | 'SHARPEN' | 'TAPER' | 'EVENT_WEEK'; }
export interface PlansService {
  today(): Promise<TodayPlan>;
  week(): Promise<WeekPlan>;
  tournament(): Promise<Tournament | null>;
  setTournament(name: string, date: string): Promise<Tournament>;
  completeStep(kind: SessionStepKind): Promise<TodayPlan>;
}

// ---------------------------------------------------------------- analytics
export interface TrendPoint { date: string; value: number; }
export interface KpiStatus { id: string; label: string; current: number | null; target: number | null; unit: string; better: 'HIGHER' | 'LOWER'; }
export interface WarRoomData {
  days: number;
  baselineDay: number | null; // 1..30 during baseline; null after
  phaseMatrix: { phase: Phase; quiet: number | null; sharp: number | null }[];
  pareto: { theme: string; pointsLost: number; count: number }[];
  openingRadar: { eco: string; name: string; evalAt15: number }[];
  clockVsComplexity: { complexity: number; seconds: number; flag: TimeFlag }[];
  stamina: { moveBucket: string; accuracy: number }[];
  trends: { retention: TrendPoint[]; puzzleRating: TrendPoint[]; sparringAccuracy: TrendPoint[]; lichessRating: TrendPoint[] };
  kpis: KpiStatus[];
  readiness: number;
}
export interface AnalyticsService {
  warRoom(days: number): Promise<WarRoomData>;
  selfReport(format: 'pdf' | 'md'): Promise<{ fileName: string; mime: string; data: string }>;
}

// ---------------------------------------------------------------- backup
export interface BackupService {
  /** Whole SQLite + repertoire PGNs, never the token (FR-DATA-01). */
  export(): Promise<{ fileName: string; bytes: Uint8Array }>;
  restore(file: Uint8Array): Promise<{ ok: boolean; message: string }>;
  /** FR-DATA-03: wipes DB, signs out of Lichess and erases Keystore token. */
  deleteAllData(): Promise<void>;
}

// ---------------------------------------------------------------- settings
export interface EngineStatus {
  primary: EngineImpl; nativeOk: boolean; wasmFallbackActive: boolean;
  lc0Enabled: boolean; lc0Mode: 'OFF' | 'AUTO'; benchmarkNps?: number; measuredAt?: string;
}
export interface AppSettings {
  theme: 'system' | 'light' | 'dark';
  touchMoveDefault: boolean;
  fadingBoardDefault: boolean;
  shockPct: number;
  backupReminderWeekly: boolean;
  keepAwake: boolean;
}
export interface Licence { name: string; licence: string; url?: string; }
export interface SettingsService {
  get(): Promise<AppSettings>;
  update(patch: Partial<AppSettings>): Promise<AppSettings>;
  engineStatus(): Promise<EngineStatus>;
  licences(): Promise<{ app: Licence; sourceUrl: string; thirdParty: Licence[] }>;
}

// ---------------------------------------------------------------- root
export interface AppServices {
  gameService: GameService;
  coach: CoachService;
  training: TrainingServices;
  lichess: LichessService;
  plans: PlansService;
  analytics: AnalyticsService;
  backup: BackupService;
  settings: SettingsService;
}

export type RouteName =
  | 'calibration' | 'plan' | 'play' | 'openings' | 'middlegame' | 'tactics' | 'endgames'
  | 'review' | 'warroom' | 'settings' | 'more';

export type { BoardArrow };
