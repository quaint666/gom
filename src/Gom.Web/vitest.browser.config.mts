import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// Node's, declared here as the project has no Node types.
declare const process: { env: Record<string, string | undefined> };

// The tests that need a real layout (where the conversation is scrolled to), which jsdom does not have. They run the page in real
// browsers against the same made-up server as the other tests. GOM_BROWSERS narrows the list, for a computer that cannot run all three.
const browsers = (process.env['GOM_BROWSERS'] ?? 'chromium,firefox,webkit').split(',') as Array<'chromium' | 'firefox' | 'webkit'>;

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  test: {
    include: ['ScriptTests/browser/**/*.test.ts'],
    setupFiles: ['ScriptTests/browser/setup.ts'],
    restoreMocks: true,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      viewport: { width: 393, height: 700 },   // a phone
      instances: browsers.map((browser) => ({ browser })),
      screenshotFailures: false,
    },
  },
});
