import { defineConfig } from 'vitest/config';

// Runs the page logic in jsdom. It cannot see layout, real focus or the real server: the .NET tests cover the API,
// and the pages were also opened in a real browser by hand.
export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  test: {
    environment: 'jsdom',
    include: ['ScriptTests/**/*.test.{ts,tsx}'],
    setupFiles: ['ScriptTests/setup.ts'],
    restoreMocks: true,
  },
});
