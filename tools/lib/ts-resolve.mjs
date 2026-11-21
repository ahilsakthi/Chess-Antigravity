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
