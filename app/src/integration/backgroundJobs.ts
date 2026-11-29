// Background jobs with a progress notification (BRD 6.2: long jobs show a progress notification and can be cancelled).
// Wraps the platform BackgroundJobNotifier (foreground service) so that
//   - notification permission is requested once, BEFORE the first service start (H-5; Android 13+ POST_NOTIFICATIONS),
//   - the notification's "Cancel" action and the Android 15 service-timeout callback abort the running job(s),
//   - overlapping jobs share one notification (reference counted) instead of stopping each other's service.
// Capacitor-free: the notifier is injected, so this is unit-tested with a fake.
import type { JobProgress } from '../platform/analysisService';

export type JobAbortReason = 'CANCELLED' | 'TIMEOUT';

export class JobCancelledError extends Error {
  readonly code = 'JOB_CANCELLED';
  constructor(readonly reason: JobAbortReason) {
    super(reason === 'TIMEOUT' ? 'Background job stopped by Android (time limit); it resumes next time the app opens' : 'Background job cancelled');
    this.name = 'JobCancelledError';
  }
}

export interface JobNotifier {
  start(p: JobProgress): Promise<boolean>;
  update(p: JobProgress): Promise<void>;
  stop(): Promise<void>;
  ensureNotificationPermission?(): Promise<unknown>;
  onCancelRequested?(fn: () => void): () => void;
  onTimeout?(fn: () => void): () => void;
}

export interface BackgroundJobs {
  /** Runs `fn` under the progress notification. `fn` should call guard() between steps to honour a cancel. */
  run<T>(label: { title?: string; text?: string }, fn: () => Promise<T>): Promise<T>;
  /** Throws JobCancelledError once the player pressed Cancel (or Android timed the service out) during the current jobs. */
  guard(): void;
  /** Why the current jobs were aborted, or null. */
  readonly aborted: JobAbortReason | null;
  cancelAll(reason?: JobAbortReason): void;
  update(p: JobProgress): void;
  dispose(): void;
}

export function createBackgroundJobs(notifier?: JobNotifier | null): BackgroundJobs {
  let active = 0;
  let aborted: JobAbortReason | null = null;
  let startP: Promise<boolean> | null = null;
  let permissionAsked: Promise<unknown> | null = null;

  const cancelAll = (reason: JobAbortReason = 'CANCELLED') => { if (active > 0) aborted = reason; };
  const unsubs = [
    notifier?.onCancelRequested?.(() => cancelAll('CANCELLED')),
    notifier?.onTimeout?.(() => cancelAll('TIMEOUT')),
  ];

  return {
    get aborted() { return aborted; },
    cancelAll,
    guard() { if (aborted) throw new JobCancelledError(aborted); },
    update(p) { if (notifier && active > 0) void notifier.update(p).catch(() => undefined); },
    async run(label, fn) {
      if (active === 0) aborted = null;
      active++;
      if (active === 1 && notifier) {
        const n = notifier;
        startP = (async () => {
          // One permission prompt per app run; a refusal never blocks the job (the service still runs, silently).
          permissionAsked ??= Promise.resolve(n.ensureNotificationPermission?.()).catch(() => undefined);
          await permissionAsked;
          return n.start({ title: label.title ?? 'Grandmaster Forge', ...(label.text ? { text: label.text } : {}) }).catch(() => false);
        })();
      }
      try {
        await startP;
        return await fn();
      } finally {
        active--;
        if (active === 0) {
          const started = startP ? await startP : false;
          startP = null;
          aborted = null;
          if (started && notifier) await notifier.stop().catch(() => undefined);
        }
      }
    },
    dispose() { for (const u of unsubs) u?.(); },
  };
}
