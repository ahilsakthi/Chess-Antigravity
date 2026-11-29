// L-3: a native build never uses an injected __GF_SERVICES__.
import { resolveServices } from '../../src/integration/resolveServices';
import type { AppServices } from '../../src/ui/services';

const svc = (name: string) => ({ name }) as unknown as AppServices;

describe('resolveServices (L-3)', () => {
  it('native: ignores an injected services object and boots the real services', async () => {
    let nativeCalls = 0;
    const r = await resolveServices({ native: true, injected: svc('evil'), createNative: async () => { nativeCalls++; return svc('real'); }, createDemo: () => svc('demo') });
    expect(r).toEqual(svc('real'));
    expect(nativeCalls).toBe(1);
  });

  it('native: a failing real bootstrap fails (it never silently falls back to demo or injected services)', async () => {
    await expect(resolveServices({ native: true, injected: svc('evil'), createNative: async () => { throw new Error('db open failed'); }, createDemo: () => svc('demo') })).rejects.toThrow('db open failed');
  });

  it('browser: injected services win (Playwright / UI tests), else demo', async () => {
    expect(await resolveServices({ native: false, injected: svc('test'), createNative: async () => svc('real'), createDemo: () => svc('demo') })).toEqual(svc('test'));
    expect(await resolveServices({ native: false, createNative: async () => svc('real'), createDemo: () => svc('demo') })).toEqual(svc('demo'));
  });
});
