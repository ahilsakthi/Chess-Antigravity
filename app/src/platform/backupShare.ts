// Backup file export / restore (FR-DATA-01) and small exports such as "Share explanation reports" (BRD 3.10).
// Native: BackupFilePlugin.kt (Storage Access Framework save/open + Android share sheet), so no extra npm
// plugin is required. Off-device: browser download / <input type=file> fallbacks for desktop testing.
// The caller (app/src/services/backup.ts, DATA) builds the bytes and guarantees the token is never included.
import { BackupFile, hasNativePlugin } from './plugins';
import { base64ToBytes, bytesToBase64 } from './base64';

export type ExportVia = 'saveAs' | 'share';
/**
 * Outcome of exportFile. `ok` is true ONLY when the native layer (or the browser) confirmed the hand-off; callers show
 * "saved"/"shared" strictly from it. `cancelled` = the player dismissed the picker / share sheet (not an error).
 * `error` is set when the hand-off failed (plugin missing, I/O error, unsafe name); it never contains file contents.
 */
export interface ExportResult { ok: boolean; via: ExportVia | 'download'; uri?: string; cancelled?: boolean; error?: string }
export interface PickedFile { name: string | null; bytes: Uint8Array }

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
export const BACKUP_MIME = 'application/octet-stream';

/** e.g. grandmaster-forge-backup-2026-11-21.gmfbackup */
export function backupFileName(now: Date = new Date(), ext = 'gmfbackup'): string {
  return `grandmaster-forge-backup-${now.toISOString().slice(0, 10)}.${ext}`;
}

export const nativeFileExportAvailable = (): boolean => hasNativePlugin('BackupFile');

/**
 * Saves (Storage Access Framework picker) or shares (Android share sheet) `bytes` as `fileName`.
 * Never throws: every failure is an `ExportResult` with ok=false (C-1: the UI must not say "Backup ready" unless ok).
 */
export async function exportFile(
  bytes: Uint8Array,
  fileName: string,
  opts: { via?: ExportVia; mimeType?: string } = {},
): Promise<ExportResult> {
  const via = opts.via ?? 'saveAs';
  if (!SAFE_NAME.test(fileName)) return { ok: false, via, error: 'unsafe file name' };
  const mimeType = opts.mimeType ?? BACKUP_MIME;
  try {
    if (nativeFileExportAvailable()) {
      const data = bytesToBase64(bytes);
      if (via === 'share') {
        const r = await BackupFile.share({ fileName, mimeType, data });
        return r.shared === true ? { ok: true, via } : { ok: false, via, cancelled: true };
      }
      const r = await BackupFile.saveAs({ fileName, mimeType, data });
      return r.saved === true ? { ok: true, via, ...(r.uri ? { uri: r.uri } : {}) } : { ok: false, via, cancelled: true };
    }
    // Off-device (desktop tests / Playwright): browser download. The native app never takes this branch (an Android
    // WebView ignores blob download links, which was the C-1 bug).
    if (typeof document === 'undefined') return { ok: false, via, error: 'no file export available in this environment' };
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeType }));
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
    return { ok: true, via: 'download' };
  } catch (e) {
    return { ok: false, via, error: e instanceof Error ? e.message : 'file export failed' };
  }
}

export function exportTextFile(text: string, fileName: string, opts: { via?: ExportVia; mimeType?: string } = {}): Promise<ExportResult> {
  return exportFile(new TextEncoder().encode(text), fileName, { mimeType: 'text/plain', ...opts });
}

/** Lets the player choose a backup file. Returns null if they cancel. */
export async function pickFile(mimeTypes: string[] = []): Promise<PickedFile | null> {
  if (nativeFileExportAvailable()) {
    const r = await BackupFile.pick({ mimeTypes });
    if (r.cancelled) return null;
    return { name: r.name, bytes: base64ToBytes(r.data) };
  }
  if (typeof document === 'undefined') throw new Error('no file picker available in this environment');
  return new Promise<PickedFile | null>((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (mimeTypes.length) input.accept = mimeTypes.join(',');
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) { resolve(null); return; }
      f.arrayBuffer().then((buf) => resolve({ name: f.name, bytes: new Uint8Array(buf) }), reject);
    };
    input.click();
  });
}
