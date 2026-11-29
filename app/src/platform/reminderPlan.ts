// Pure scheduling logic for the app's local reminders (H-10): tournament countdown reminders (FR-PLAN-03) and the weekly
// backup reminder (FR-DATA-02). No Capacitor import here, so it is unit-tested directly; app/src/platform/reminders.ts
// hands the result to @capacitor/local-notifications.
//
// Notification ids are fixed, so re-planning replaces the previous schedule instead of piling up duplicates.
export const REMINDER_IDS = {
  BACKUP_WEEKLY: 9001,
  TOURNAMENT_WEEK: 9101,
  TOURNAMENT_EVE: 9102,
  TOURNAMENT_DAY: 9103,
} as const;
export type ReminderKind = keyof typeof REMINDER_IDS;
export const ALL_REMINDER_IDS: readonly number[] = Object.values(REMINDER_IDS);

/** Capacitor Weekday numbering: Sunday = 1 … Saturday = 7. */
export interface WeeklyTime { weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7; hour: number; minute: number }

export interface ReminderSpec {
  id: number;
  kind: ReminderKind;
  title: string;
  body: string;
  /** One-off local fire time (ISO instant). */
  at?: string;
  /** Repeats every week at this local time. */
  weekly?: WeeklyTime;
}

/** PROPOSED local times (configurable): evening before and a week before at the evening, morning of the event. */
export const REMINDER_TIMES = {
  weekBefore: { hour: 18, minute: 0 },
  eve: { hour: 19, minute: 0 },
  morningOf: { hour: 7, minute: 30 },
  backup: { weekday: 1 as const, hour: 18, minute: 0 }, // Sunday evening
} as const;

export interface PlanInput {
  now: Date;
  tournament: { name: string; date: string } | null;
  backupWeekly: boolean;
}

function localTime(date: string, daysBefore: number, hour: number, minute: number): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - daysBefore, hour, minute, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

const cleanName = (n: string) => n.replace(/\s+/g, ' ').trim().slice(0, 60) || 'your tournament';

/** Reminders that should exist right now. Times already in the past (or within a minute) are dropped. */
export function planReminders(input: PlanInput): ReminderSpec[] {
  const out: ReminderSpec[] = [];
  const t = input.tournament;
  if (t) {
    const name = cleanName(t.name);
    const slots: Array<[ReminderKind, number, { hour: number; minute: number }, string, string]> = [
      ['TOURNAMENT_WEEK', 7, REMINDER_TIMES.weekBefore, 'One week to go', `${name} is in a week. Keep the daily plan going.`],
      ['TOURNAMENT_EVE', 1, REMINDER_TIMES.eve, 'Tournament tomorrow', `${name} is tomorrow. Light review only, then rest.`],
      ['TOURNAMENT_DAY', 0, REMINDER_TIMES.morningOf, 'Tournament day', `${name} is today. Good luck!`],
    ];
    for (const [kind, before, time, title, body] of slots) {
      const at = localTime(t.date, before, time.hour, time.minute);
      if (at && at.getTime() > input.now.getTime() + 60_000) out.push({ id: REMINDER_IDS[kind], kind, title, body, at: at.toISOString() });
    }
  }
  if (input.backupWeekly) {
    out.push({
      id: REMINDER_IDS.BACKUP_WEEKLY, kind: 'BACKUP_WEEKLY', title: 'Weekly backup',
      body: 'Save a backup of your training from Settings so a lost phone does not cost you your progress.',
      weekly: { weekday: REMINDER_TIMES.backup.weekday, hour: REMINDER_TIMES.backup.hour, minute: REMINDER_TIMES.backup.minute },
    });
  }
  return out;
}
