// TRAINING workstream — single facade wiring the training domain modules for the UI (BRD §5.1 openings/srs/
// scouting/journal/woodpecker/tactics/calibration/plans/analytics-KPI contracts).
import type { Db, IdSource, TimeSource } from '../shared/platform';
import { cryptoIds, systemTime } from '../shared/platform';
import type { AnalysisProvider, ExplorerPort } from '../shared/ports';
import type { Color } from '../shared/types';
import * as cal from '../domain/calibration';
import * as srs from '../domain/srsScheduler';
import * as journal from '../domain/journal';
import * as wp from '../domain/woodpecker';
import * as plan from '../domain/planGenerator';
import * as ready from '../domain/readinessEngine';
import * as dossier from '../domain/dossier';

export interface TrainingDeps {
  db: Db;
  time?: TimeSource;
  ids?: IdSource;
  explorer?: ExplorerPort | null;
  analysis?: AnalysisProvider | null;
  rng?: cal.Rng;
}

export class TrainingServices {
  readonly db: Db; readonly time: TimeSource; readonly ids: IdSource;
  readonly explorer: ExplorerPort | null; readonly analysis: AnalysisProvider | null; readonly rng: cal.Rng;

  constructor(deps: TrainingDeps) {
    this.db = deps.db; this.time = deps.time ?? systemTime; this.ids = deps.ids ?? cryptoIds;
    this.explorer = deps.explorer ?? null; this.analysis = deps.analysis ?? null; this.rng = deps.rng ?? Math.random;
  }

  readonly profile = {
    ensure: (o?: { displayName?: string; reportedLichessRapid?: number }) => cal.ensureProfile(this.db, this.time, o),
    settings: () => cal.readSettings(this.db),
    updateSettings: (p: Partial<cal.TrainingSettings>) => cal.updateSettings(this.db, this.time, p),
  };

  readonly repertoire = {
    create: (i: Parameters<typeof srs.createRepertoire>[3]) => srs.createRepertoire(this.db, this.ids, this.time, i),
    list: (activeOnly = false) => srs.listRepertoires(this.db, { activeOnly }),
    setActive: (id: string, active: boolean) => srs.setRepertoireActive(this.db, this.time, id, active),
    importPgn: (id: string, pgn: string, playerColor?: Color) => srs.importRepertoirePgn(this.db, this.ids, this.time, id, pgn, playerColor),
    nodes: (id: string) => srs.getRepertoireNodes(this.db, id),
    updateBriefing: (nodeId: string, b: Record<string, unknown>) => srs.updateBriefing(this.db, nodeId, b),
  };

  readonly srs = {
    /** Weighted multi-arsenal session with shock injection; answers are final (no undo). */
    buildSession: (o: { limit?: number } = {}) =>
      srs.buildSession(this.db, this.ids, this.time, { ...o, explorer: this.explorer, analysis: this.analysis, rng: this.rng }),
    addShockToRepertoire: (shockDrillId: string) => srs.addShockToRepertoire(this.db, this.ids, this.time, shockDrillId),
  };

  readonly openings = {
    debrief: (gameId: string) => srs.debriefGame(this.db, gameId),
    debriefPlies: (plies: { uci: string }[], color: Color) => srs.openingDebrief(this.db, plies, color),
    lineRetention: (repertoireId: string, sinceIso?: string) => srs.lineRetention(this.db, repertoireId, sinceIso),
    arsenalRetention: (sinceIso?: string) => srs.arsenalRetention(this.db, this.time, sinceIso),
  };

  readonly scouting = {
    buildDossier: (i: dossier.BuildDossierInput) => dossier.buildDossier(this.db, this.ids, this.time, i),
  };

  readonly journal = {
    createFromMove: (i: journal.CreateJournalInput) => journal.createFromMove(this.db, this.ids, this.time, i),
    createFromGame: (gameId: string) => journal.createFromGame(this.db, this.ids, this.time, gameId),
    due: (limit?: number) => journal.due(this.db, this.time, limit),
    submit: (id: string, moves: string[], ms?: number) => journal.submit(this.db, this.ids, this.time, id, moves, ms),
  };

  readonly woodpecker = {
    createSet: (i: wp.CreateSetInput & { puzzleIds?: string[] }) => wp.createSet(this.db, this.ids, this.time, i),
    startSet: (setId: string) => wp.startSet(this.db, this.ids, this.time, setId),
    nextPuzzle: (setId: string) => wp.nextSetPuzzle(this.db, setId),
    submit: (i: { setId: string; puzzleId: string; submittedMoves: string[]; timeSpentMs: number }) => wp.submitWoodpeckerAttempt(this.db, this.ids, this.time, i),
    startNextCycle: (setId: string, override = false) => wp.startNextCycle(this.db, this.ids, this.time, setId, { override }),
    motifWeights: () => wp.motifWeightsFromMisses(this.db),
  };

  readonly tactics = {
    nextLadder: () => wp.nextLadderPuzzle(this.db),
    nextMotif: () => wp.nextMotifPuzzle(this.db, this.rng),
    submit: (i: Parameters<typeof wp.submitPuzzleAttempt>[3]) => wp.submitPuzzleAttempt(this.db, this.ids, this.time, i),
    warmup: () => wp.buildWarmup(this.db, this.ids, this.time),
    failedPuzzles: () => wp.failedPuzzles(this.db),
  };

  readonly calibration = {
    start: (type: 'INITIAL' | 'MONTHLY') => cal.startCalibration(this.db, this.ids, this.time, type),
    recordGame: (runId: string, gameId: string) => cal.recordAssessmentGame(this.db, runId, gameId),
    nextAssessmentCap: (games: cal.AssessmentGameResult[]) => cal.currentRating(this.db).then((seed) => cal.nextAssessmentCap(games, seed)),
    submitPuzzleTest: (runId: string, answers: cal.PuzzleTestAnswer[]) => cal.submitPuzzleTest(this.db, this.ids, this.time, runId, answers),
    submitOpeningRecall: (runId: string, r: { correct: number; total: number }) => cal.submitOpeningRecall(this.db, runId, r),
    complete: (runId: string, o?: { games?: cal.AssessmentGameResult[] }) => cal.completeCalibration(this.db, this.ids, this.time, runId, o),
    monthlyDue: () => cal.isMonthlyRecalibrationDue(this.db, this.time),
    monthly: () => cal.monthlyRecalibration(this.db, this.ids, this.time),
  };

  readonly plans = {
    week: () => plan.generateWeeklyPlan(this.db, this.ids, this.time),
    today: () => plan.todaySession(this.db, this.ids, this.time),
    complete: (sessionId: string, results?: unknown[]) => plan.completeSession(this.db, this.time, sessionId, results),
    setTournament: (name: string, date: string) => plan.setTournament(this.db, this.ids, this.time, { name, date }),
    clearTournament: () => plan.setTournament(this.db, this.ids, this.time, null),
  };

  readonly readiness = {
    seedDefaults: () => ready.seedSpecDefaults(this.db, this.ids, this.time),
    report: (days?: number) => ready.readinessReport(this.db, this.time, days),
    baseline: () => ready.baselineStatus(this.db, this.time),
    proposeDay30: (force = false) => ready.proposeDay30Targets(this.db, this.time, { force }),
    acceptDay30: (p: ready.TargetProposal[], o?: Parameters<typeof ready.acceptDay30Targets>[4]) => ready.acceptDay30Targets(this.db, this.ids, this.time, p, o),
  };
}
