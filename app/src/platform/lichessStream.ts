// NdjsonStreamClient (app/src/shared/platform.ts) over LichessStreamPlugin.kt (build guide C-4, FR-LICH-09).
//
// Security: the request's headers (incl. any Authorization bearer) are DELIBERATELY IGNORED. The native plugin
// reads the OAuth token from SecureStore itself, fixes the host to https://lichess.org and only ever requests
// /api/board/game/stream/{gameId} or /api/stream/event, so JS cannot point a stream anywhere else.
// Reconnect policy: none here. "timeout"/"error" reject `done`; the caller (botBridge) reopens with backoff after
// asking /api/account/playing, and Lichess then sends a fresh gameFull which resyncs the game.
import type { HttpRequest, LineStream, NdjsonStreamClient } from '../shared/platform';
import { LichessStream, type LichessStreamPlugin, type PluginListenerHandle } from './plugins';

const HOST = 'https://lichess.org';
const GAME_PATH = /^\/api\/board\/game\/stream\/([A-Za-z0-9]{8,12})$/;
const EVENTS_PATH = '/api/stream/event';

export type LichessStreamTarget = { gameId: string } | { events: true };

/** Maps a request URL to the only two stream targets the native plugin supports; throws for anything else. */
export function parseLichessStreamUrl(rawUrl: string): LichessStreamTarget {
  if (!rawUrl.startsWith(HOST + '/')) throw new Error('stream host not allowed');
  const rest = rawUrl.slice(HOST.length);
  if (rest.includes('?') || rest.includes('#')) throw new Error('stream URL must not carry a query');
  if (rest === EVENTS_PATH) return { events: true };
  const m = GAME_PATH.exec(rest);
  if (m && m[1]) return { gameId: m[1] };
  throw new Error('stream path not allowed');
}

type StreamEvent =
  | { kind: 'line'; id: string; line: string }
  | { kind: 'end'; id: string; reason: string; status: number };

export function createNativeNdjsonStreamClient(plugin: LichessStreamPlugin = LichessStream): NdjsonStreamClient {
  return {
    open(req: HttpRequest, onLine: (line: string) => void): LineStream {
      let id: string | null = null;
      let closeRequested = false;
      let finished = false;
      const buffered: StreamEvent[] = [];
      const handles: PluginListenerHandle[] = [];
      let resolveDone!: () => void;
      let rejectDone!: (e: Error) => void;
      const done = new Promise<void>((res, rej) => { resolveDone = res; rejectDone = rej; });
      // A rejected `done` that nobody awaited yet must not surface as an unhandled rejection.
      done.catch(() => undefined);

      const detach = (): void => {
        for (const h of handles.splice(0)) void Promise.resolve(h.remove()).catch(() => undefined);
      };
      const finish = (err?: Error): void => {
        if (finished) return;
        finished = true;
        detach();
        if (err) rejectDone(err); else resolveDone();
      };
      const dispatch = (ev: StreamEvent): void => {
        if (finished || ev.id !== id) return;
        if (ev.kind === 'line') {
          try { onLine(ev.line); } catch { /* a consumer bug must not kill the stream */ }
          return;
        }
        if (ev.reason === 'closed' || ev.reason === 'eof') finish();
        else finish(new Error(`lichess stream ended: ${ev.reason}${ev.status ? ` (HTTP ${ev.status})` : ''}`));
      };
      const receive = (ev: StreamEvent): void => {
        if (id === null) buffered.push(ev); // events can arrive before open() resolves
        else dispatch(ev);
      };

      const start = async (): Promise<void> => {
        const target = parseLichessStreamUrl(req.url);
        handles.push(await plugin.addListener('line', (e) => receive({ kind: 'line', id: e.id, line: e.line })));
        handles.push(await plugin.addListener('end', (e) => receive({ kind: 'end', id: e.id, reason: e.reason, status: e.status })));
        if (closeRequested) { detach(); return; }
        const opened = await plugin.open(target);
        id = opened.id;
        if (closeRequested) { await plugin.close({ id }).catch(() => undefined); detach(); return; }
        for (const ev of buffered.splice(0)) dispatch(ev);
      };
      start().catch((e: unknown) => finish(e instanceof Error ? e : new Error('could not open lichess stream')));

      return {
        done,
        close(): void {
          if (closeRequested) return;
          closeRequested = true;
          if (id !== null) void plugin.close({ id }).catch(() => undefined);
          finish();
        },
      };
    },
  };
}

/** Closes every native stream (app teardown / delete-all). Never throws. */
export async function closeAllLichessStreams(plugin: Pick<LichessStreamPlugin, 'closeAll'> = LichessStream): Promise<void> {
  try { await plugin.closeAll(); } catch { /* plugin missing or already gone */ }
}
