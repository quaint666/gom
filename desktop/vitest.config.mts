import { defineConfig } from 'vitest/config';

// The shell's rules run in plain Node: they never touch Electron, so a test needs no window and no display.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    restoreMocks: true,
  },
});
