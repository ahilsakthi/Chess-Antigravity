// C-1: exportFile reports a REAL result. The UI shows "saved" / "shared" only from `ok`.
import { vi } from 'vitest';

const plugin = { saveAs: vi.fn(), share: vi.fn(), pick: vi.fn() };
let native = true;
vi.mock('../../src/platform/plugins', () => ({
  BackupFile: plugin,
  hasNativePlugin: () => native,
}));

const { exportFile, exportTextFile } = await import('../../src/platform/backupShare');
const bytes = new Uint8Array([1, 2, 3]);

describe('exportFile', () => {
  beforeEach(() => { native = true; plugin.saveAs.mockReset(); plugin.share.mockReset(); });

  it('saveAs: ok only when Android confirms the save, with the uri', async () => {
    plugin.saveAs.mockResolvedValue({ saved: true, uri: 'content://x/backup.gfbak' });
    expect(await exportFile(bytes, 'grandmaster-forge-2026-11-29.gfbak')).toEqual({ ok: true, via: 'saveAs', uri: 'content://x/backup.gfbak' });
    expect(plugin.saveAs).toHaveBeenCalledWith({ fileName: 'grandmaster-forge-2026-11-29.gfbak', mimeType: 'application/octet-stream', data: 'AQID' });
  });

  it('a dismissed picker / share sheet is ok=false + cancelled (not an error, not a success)', async () => {
    plugin.saveAs.mockResolvedValue({ saved: false });
    expect(await exportFile(bytes, 'a.gfbak')).toEqual({ ok: false, via: 'saveAs', cancelled: true });
    plugin.share.mockResolvedValue({ shared: false });
    expect(await exportFile(bytes, 'a.md', { via: 'share' })).toEqual({ ok: false, via: 'share', cancelled: true });
  });

  it('share: ok when shared; a plugin error becomes ok=false + error (never a throw, never a fake success)', async () => {
    plugin.share.mockResolvedValue({ shared: true });
    expect(await exportFile(bytes, 'report.md', { via: 'share', mimeType: 'text/markdown' })).toEqual({ ok: true, via: 'share' });
    plugin.saveAs.mockRejectedValue(new Error('disk full'));
    expect(await exportFile(bytes, 'a.gfbak')).toEqual({ ok: false, via: 'saveAs', error: 'disk full' });
    plugin.saveAs.mockResolvedValue({ saved: 'yes' }); // anything but a strict true is not a success
    expect((await exportFile(bytes, 'a.gfbak')).ok).toBe(false);
  });

  it('unsafe file names are refused without touching the plugin', async () => {
    for (const bad of ['../x.gfbak', 'a/b.md', '', '.hidden', 'a b.md', 'x'.repeat(101)]) {
      expect(await exportFile(bytes, bad)).toMatchObject({ ok: false, error: 'unsafe file name' });
    }
    expect(plugin.saveAs).not.toHaveBeenCalled();
  });

  it('exportTextFile encodes UTF-8 text through the same path', async () => {
    plugin.share.mockResolvedValue({ shared: true });
    await exportTextFile('héllo', 'notes.txt', { via: 'share' });
    expect(plugin.share).toHaveBeenCalledWith({ fileName: 'notes.txt', mimeType: 'text/plain', data: Buffer.from('héllo').toString('base64') });
  });

  it('off-device with no DOM: reports unavailable instead of throwing', async () => {
    native = false;
    expect(await exportFile(bytes, 'a.gfbak')).toMatchObject({ ok: false, error: expect.stringMatching(/no file export/) });
  });
});
