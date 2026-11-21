import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    globals: true,
    include: ['app/tests/**/*.test.ts', 'app/tests/**/*.test.tsx'],
    environment: 'node',
    environmentMatchGlobs: [['app/tests/ui/**', 'happy-dom']],
    testTimeout: 20000,
    pool: 'forks',
  },
});
