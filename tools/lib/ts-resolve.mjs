// Node ESM resolve hook used ONLY when tools run under `node --experimental-strip-types`.
// App code (e.g. app/src/engine/nodeEngine.ts) uses extensionless relative imports that Vite/Vitest
// resolve but plain Node does not. This hook retries such specifiers with a `.ts` suffix.
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    const rel = specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/');
    if (rel && !/\.[cm]?[jt]sx?$/.test(specifier) && context.parentURL && context.parentURL.endsWith('.ts')) {
      for (const ext of ['.ts', '/index.ts']) {
        try { return await nextResolve(specifier + ext, context); } catch { /* try next */ }
      }
    }
    throw err;
  }
}

// App modules import JSON without `with { type: 'json' }` (fine under Vite). Under plain Node, serve such
// imports as an ES module exporting the parsed JSON so the import-attribute check is not triggered.
import { readFile } from 'node:fs/promises';
export async function load(url, context, nextLoad) {
  if (url.startsWith('file:') && url.endsWith('.json') && context.importAttributes?.type !== 'json') {
    const text = await readFile(new URL(url), 'utf8');
    JSON.parse(text); // fail loudly on invalid JSON
    return { format: 'module', source: `export default ${text};`, shortCircuit: true };
  }
  return nextLoad(url, context);
}
