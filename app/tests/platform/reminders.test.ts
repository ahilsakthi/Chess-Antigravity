// H-10: reminder planning (pure) and the local-notifications adapter (fake plugin, no Capacitor).
import { planReminders, REMINDER_IDS, ALL_REMINDER_IDS } from '../../src/platform/reminderPlan';
import { createReminderScheduler, loadLocalNotificationsPlugin, type LocalNotificationsLike } from '../../src/platform/reminders';

// The Capacitor plugin object is a proxy that throws if anything reads `.then` on it. The JS engine does exactly that on
// the value an async function resolves with, which is how the shipped build produced
// `"LocalNotifications.then()" is not implemented on android` and never scheduled a reminder.
vi.mock('@capacitor/local-notifications', () => {
  const real = {
    checkPermissions: async () => ({ display: 'granted' }),
    requestPermissions: async () => ({ display: 'granted' }),
    schedule: async () => undefined,
    cancel: async () => undefined,
  };
  const proxy = new Proxy(real, {
    get(target, key) {
      if (key === 'then') throw new Error('"LocalNotifications.then()" is not implemented on android');
      return (target as Record<string | symbol, unknown>)[key];
    },
  });
  return { LocalNotifications: proxy };
});

const at = (iso: string) => new Date(iso);
const local = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h, 0, 0, 0);

describe('planReminders (pure)', () => {
  it('tournament: a week before (evening), the evening before, and the morning of; times in the past are dropped', () => {
    const now = local(2026, 12, 1, 9);
    const r = planReminders({ now, tournament: { name: 'City Open', date: '2026-12-20' }, backupWeekly: false });
    expect(r.map((x) => x.kind)).toEqual(['TOURNAMENT_WEEK', 'TOURNAMENT_EVE', 'TOURNAMENT_DAY']);
    const when = r.map((x) => new Date(x.at!));
    expect([when[0]!.getDate(), when[0]!.getHours()]).toEqual([13, 18]);
    expect([when[1]!.getDate(), when[1]!.getHours()]).toEqual([19, 19]);
    expect([when[2]!.getDate(), when[2]!.getHours(), when[2]!.getMinutes()]).toEqual([20, 7, 30]);
    expect(r.every((x) => x.body.includes('City Open'))).toBe(true);
    // 3 days to go: the one-week reminder is already past
    const late = planReminders({ now: local(2026, 12, 17, 9), tournament: { name: 'X', date: '2026-12-20' }, backupWeekly: false });
    expect(late.map((x) => x.kind)).toEqual(['TOURNAMENT_EVE', 'TOURNAMENT_DAY']);
    // the day itself, after 07:30: nothing left
    expect(planReminders({ now: local(2026, 12, 20, 9), tournament: { name: 'X', date: '2026-12-20' }, backupWeekly: false })).toEqual([]);
  });

  it('weekly backup reminder: Sunday evening, repeating; independent of the tournament', () => {
    const r = planReminders({ now: local(2026, 12, 1), tournament: null, backupWeekly: true });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: REMINDER_IDS.BACKUP_WEEKLY, kind: 'BACKUP_WEEKLY', weekly: { weekday: 1, hour: 18, minute: 0 } });
    expect(r[0]!.at).toBeUndefined();
    expect(planReminders({ now: local(2026, 12, 1), tournament: null, backupWeekly: false })).toEqual([]);
  });

  it('ids are fixed and unique (re-planning replaces, never duplicates); bad dates and long names are handled', () => {
    expect(new Set(ALL_REMINDER_IDS).size).toBe(ALL_REMINDER_IDS.length);
    expect(planReminders({ now: local(2026, 12, 1), tournament: { name: 'X', date: 'not-a-date' }, backupWeekly: false })).toEqual([]);
    const r = planReminders({ now: local(2026, 12, 1), tournament: { name: `  ${'A'.repeat(200)}\n  Open `, date: '2026-12-25' }, backupWeekly: false });
    expect(r[0]!.body.length).toBeLessThan(140);
    void at;
  });
});

function fakePlugin(initial: 'granted' | 'denied' | 'prompt', afterRequest: 'granted' | 'denied' = 'granted') {
  const calls: string[] = [];
  const scheduled: Array<Parameters<LocalNotificationsLike['schedule']>[0]> = [];
  let perm: 'granted' | 'denied' | 'prompt' = initial;
  const p: LocalNotificationsLike = {
    async checkPermissions() { calls.push('check'); return { display: perm }; },
    async requestPermissions() { calls.push('request'); perm = afterRequest; return { display: perm }; },
    async schedule(o) { calls.push('schedule'); scheduled.push(o); return {}; },
    async cancel(o) { calls.push(`cancel:${o.notifications.length}`); },
  };
  return { p, calls, scheduled };
}

describe('createReminderScheduler (adapter)', () => {
  const specs = planReminders({ now: local(2026, 12, 1), tournament: { name: 'Open', date: '2026-12-20' }, backupWeekly: true });

  it('schedules every notification INEXACT (never the exact-alarm settings screen) and cancels the old ones first', async () => {
    const f = fakePlugin('granted');
    const s = createReminderScheduler({ plugin: async () => f.p, available: true });
    const r = await s.apply(specs);
    expect(r).toEqual({ permission: 'granted', scheduled: 4 });
    expect(f.calls).toEqual(['check', `cancel:${ALL_REMINDER_IDS.length}`, 'schedule']);
    const n = f.scheduled[0]!.notifications;
    expect(n.every((x) => x.isExactNotification === false && x.schedule.allowWhileIdle === false)).toBe(true);
    expect(n.find((x) => x.id === REMINDER_IDS.BACKUP_WEEKLY)!.schedule.on).toEqual({ weekday: 1, hour: 18, minute: 0 });
    expect(n.find((x) => x.id === REMINDER_IDS.TOURNAMENT_EVE)!.schedule.at).toBeInstanceOf(Date);
  });

  it('asks for the OS permission only when told to (a player action), never at start-up', async () => {
    const quiet = fakePlugin('prompt');
    expect(await createReminderScheduler({ plugin: async () => quiet.p, available: true }).apply(specs)).toEqual({ permission: 'prompt', scheduled: 0 });
    expect(quiet.calls).not.toContain('request');
    expect(quiet.calls).not.toContain('schedule');
    const asked = fakePlugin('prompt', 'granted');
    expect(await createReminderScheduler({ plugin: async () => asked.p, available: true }).apply(specs, { askPermission: true })).toEqual({ permission: 'granted', scheduled: 4 });
    const refused = fakePlugin('prompt', 'denied');
    expect(await createReminderScheduler({ plugin: async () => refused.p, available: true }).apply(specs, { askPermission: true })).toEqual({ permission: 'denied', scheduled: 0 });
    expect(refused.calls).not.toContain('schedule');
  });

  it('an empty plan just clears the old reminders; plugin failures never throw; unavailable platforms are a no-op', async () => {
    const f = fakePlugin('granted');
    expect(await createReminderScheduler({ plugin: async () => f.p, available: true }).apply([])).toEqual({ permission: 'granted', scheduled: 0 });
    expect(f.calls).toContain(`cancel:${ALL_REMINDER_IDS.length}`);
    expect(f.calls).not.toContain('schedule');
    const broken = createReminderScheduler({ plugin: async () => { throw new Error('no plugin'); }, available: true });
    expect(await broken.apply(specs)).toEqual({ permission: 'denied', scheduled: 0 });
    await expect(broken.cancelAll()).resolves.toBeUndefined();
    const off = createReminderScheduler({ available: false });
    expect(off.available).toBe(false);
    expect(await off.apply(specs)).toEqual({ permission: 'unavailable', scheduled: 0 });
  });
});

describe('the real plugin loader (android proxy)', () => {
  it('does not read .then on the plugin proxy, so reminders can actually be scheduled', async () => {
    const plugin = await loadLocalNotificationsPlugin();
    expect(await plugin.checkPermissions()).toEqual({ display: 'granted' });
    expect(Object.keys(plugin).sort()).toEqual(['cancel', 'checkPermissions', 'requestPermissions', 'schedule']);
  });
});
