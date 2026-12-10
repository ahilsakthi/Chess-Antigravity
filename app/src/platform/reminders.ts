// Local reminders over @capacitor/local-notifications (H-10, FR-PLAN-03, FR-DATA-02). The schedule itself comes from the
// pure planner (reminderPlan.ts).
//
// Exactness: every notification is scheduled with isExactNotification:false, i.e. an INEXACT alarm, so the plugin never
// sends the player to the "Alarms & reminders" settings screen. (The plugin's manifest still merges
// SCHEDULE_EXACT_ALARM; it is deliberately left alone.) Reminders can fire a few minutes late; that is fine here.
//
// The OS notification permission is only requested on a player action (enabling the backup reminder or setting a
// tournament), never as a start-up surprise: `apply(specs, { askPermission: false })` just reschedules when already granted.
import { hasNativePlugin } from './plugins';
import { ALL_REMINDER_IDS, type ReminderSpec } from './reminderPlan';

type Perm = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale';
/** The subset of @capacitor/local-notifications used here (tests pass a fake). */
export interface LocalNotificationsLike {
  checkPermissions(): Promise<{ display: Perm }>;
  requestPermissions(): Promise<{ display: Perm }>;
  schedule(o: { notifications: Array<{
    id: number; title: string; body: string; isExactNotification: boolean;
    schedule: { at?: Date; on?: { weekday: number; hour: number; minute: number }; allowWhileIdle: boolean };
  }> }): Promise<unknown>;
  cancel(o: { notifications: Array<{ id: number }> }): Promise<void>;
}

export interface ApplyResult { permission: Perm | 'unavailable'; scheduled: number }
export interface ReminderScheduler {
  readonly available: boolean;
  /** Cancels this app's reminders and schedules `specs`. Without permission nothing is scheduled. */
  apply(specs: ReminderSpec[], opts?: { askPermission?: boolean }): Promise<ApplyResult>;
  cancelAll(): Promise<void>;
}

export async function loadLocalNotificationsPlugin(): Promise<LocalNotificationsLike> {
  const m = await import('@capacitor/local-notifications');
  const p = m.LocalNotifications as unknown as LocalNotificationsLike;
  // Hand back a plain wrapper, not the plugin proxy itself. Returning the proxy from an async function makes the engine
  // read its `then` (to see whether it is a promise), and the Capacitor proxy throws
  // `"LocalNotifications.then()" is not implemented on android`, which made every reminder silently fail to schedule.
  return {
    checkPermissions: () => p.checkPermissions(),
    requestPermissions: () => p.requestPermissions(),
    schedule: (o) => p.schedule(o),
    cancel: (o) => p.cancel(o),
  };
}

export function createReminderScheduler(opts: { plugin?: () => Promise<LocalNotificationsLike>; available?: boolean } = {}): ReminderScheduler {
  const available = opts.available ?? hasNativePlugin('LocalNotifications');
  const plugin = opts.plugin ?? loadLocalNotificationsPlugin;
  if (!available) {
    return { available: false, async apply() { return { permission: 'unavailable', scheduled: 0 }; }, async cancelAll() { /* nothing to cancel off-device */ } };
  }
  const cancelAll = async () => {
    try { await (await plugin()).cancel({ notifications: ALL_REMINDER_IDS.map((id) => ({ id })) }); } catch { /* nothing pending */ }
  };
  return {
    available: true,
    cancelAll,
    async apply(specs, o = {}) {
      try {
        const p = await plugin();
        let perm = (await p.checkPermissions()).display;
        if (perm !== 'granted' && o.askPermission && specs.length > 0) perm = (await p.requestPermissions()).display;
        await cancelAll();
        if (perm !== 'granted' || specs.length === 0) return { permission: perm, scheduled: 0 };
        await p.schedule({
          notifications: specs.map((s) => ({
            id: s.id, title: s.title, body: s.body, isExactNotification: false,
            schedule: s.weekly
              ? { on: { weekday: s.weekly.weekday, hour: s.weekly.hour, minute: s.weekly.minute }, allowWhileIdle: false }
              : { at: new Date(s.at!), allowWhileIdle: false },
          })),
        });
        return { permission: perm, scheduled: specs.length };
      } catch {
        return { permission: 'denied', scheduled: 0 };
      }
    },
  };
}
