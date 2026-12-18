import { defineConfig } from 'vitest/config';

// Runs the page logic in jsdom. It cannot see layout, real focus or the real server: the .NET tests cover the API,
// and the pages were also opened in a real browser by hand. What depends on layout is tested in ScriptTests/browser.
export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  test: {
    environment: 'jsdom',
    include: ['ScriptTests/**/*.test.{ts,tsx}'],
    exclude: ['ScriptTests/browser/**'],   // real browsers: vitest.browser.config.mts
    setupFiles: ['ScriptTests/setup.ts'],
    restoreMocks: true,
  },
});
