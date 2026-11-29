import { describe, expect, it, vi } from 'vitest';
import { closeAllLichessStreams, createNativeNdjsonStreamClient, parseLichessStreamUrl } from '../../src/platform/lichessStream';
import type { LichessStreamPlugin } from '../../src/platform/plugins';

type Fn = (e: any) => void;
function fakePlugin() {
  const listeners: Record<string, Fn[]> = { line: [], end: [] };
  const removed = vi.fn();
  const plugin = {
    open: vi.fn(async () => ({ id: 's1' })),
    close: vi.fn(async () => undefined),
    closeAll: vi.fn(async () => undefined),
    addListener: vi.fn(async (ev: string, fn: Fn) => {
      listeners[ev]!.push(fn);
      return { remove: async () => { removed(); } };
    }),
  } as unknown as LichessStreamPlugin;
  const emit = (ev: 'line' | 'end', data: unknown) => listeners[ev]!.forEach((f) => f(data));
  return { plugin, emit, removed };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const req = (url: string) => ({ method: 'GET' as const, url, headers: { Authorization: 'Bearer SECRET' } });

describe('parseLichessStreamUrl', () => {
  it('accepts only the two allowed endpoints on lichess.org', () => {
    expect(parseLichessStreamUrl('https://lichess.org/api/stream/event')).toEqual({ events: true });
    expect(parseLichessStreamUrl('https://lichess.org/api/board/game/stream/AbCd1234')).toEqual({ gameId: 'AbCd1234' });
    for (const bad of [
      'http://lichess.org/api/stream/event',
      'https://evil.example/api/stream/event',
      'https://lichess.org.evil.example/api/stream/event',
      'https://lichess.org/api/stream/event?x=1',
      'https://lichess.org/api/account',
      'https://lichess.org/api/board/game/stream/../../account',
      'https://lichess.org/api/board/game/stream/ab',
      'https://lichess.org//evil.example/api/stream/event',
    ]) expect(() => parseLichessStreamUrl(bad), bad).toThrow();
  });
});

describe('createNativeNdjsonStreamClient', () => {
  it('never passes headers or token to the native plugin', async () => {
    const { plugin } = fakePlugin();
    createNativeNdjsonStreamClient(plugin).open(req('https://lichess.org/api/board/game/stream/AbCd1234'), () => undefined);
    await tick();
    expect(plugin.open).toHaveBeenCalledWith({ gameId: 'AbCd1234' });
    expect(JSON.stringify((plugin.open as any).mock.calls)).not.toContain('SECRET');
  });

  it('delivers only its own lines (including ones buffered before open resolves) and resolves done on eof', async () => {
    const { plugin, emit, removed } = fakePlugin();
    const lines: string[] = [];
    const s = createNativeNdjsonStreamClient(plugin).open(req('https://lichess.org/api/stream/event'), (l) => lines.push(l));
    await tick();
    emit('line', { id: 's1', line: '{"a":1}' });
    emit('line', { id: 'other', line: 'nope' });
    emit('end', { id: 's1', reason: 'eof', status: 200 });
    await expect(s.done).resolves.toBeUndefined();
    expect(lines).toEqual(['{"a":1}']);
    expect(removed).toHaveBeenCalledTimes(2);
  });

  it('rejects done on timeout / http errors', async () => {
    const { plugin, emit } = fakePlugin();
    const s = createNativeNdjsonStreamClient(plugin).open(req('https://lichess.org/api/stream/event'), () => undefined);
    await tick();
    emit('end', { id: 's1', reason: 'http', status: 429 });
    await expect(s.done).rejects.toThrow(/http.*429/);
  });

  it('close() closes the native stream and resolves done', async () => {
    const { plugin } = fakePlugin();
    const s = createNativeNdjsonStreamClient(plugin).open(req('https://lichess.org/api/stream/event'), () => undefined);
    await tick();
    s.close();
    await expect(s.done).resolves.toBeUndefined();
    expect(plugin.close).toHaveBeenCalledWith({ id: 's1' });
  });

  it('rejects done for a disallowed URL without calling the plugin', async () => {
    const { plugin } = fakePlugin();
    const s = createNativeNdjsonStreamClient(plugin).open(req('https://lichess.org/api/account'), () => undefined);
    await expect(s.done).rejects.toThrow();
    expect(plugin.open).not.toHaveBeenCalled();
  });
});

describe('closeAllLichessStreams', () => {
  it('asks the native plugin to close every stream and never throws', async () => {
    const { plugin } = fakePlugin();
    await closeAllLichessStreams(plugin);
    expect(plugin.closeAll).toHaveBeenCalledTimes(1);
    await expect(closeAllLichessStreams({ closeAll: async () => { throw new Error('plugin gone'); } })).resolves.toBeUndefined();
  });
});
