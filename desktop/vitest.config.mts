import { defineConfig } from 'vitest/config';

// The shell's rules run in plain Node: they never touch Electron, so a test needs no window and no display.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // The two tests that start the real app share dist/: built once, before any of them, not by each while another runs from it.
    globalSetup: ['tests/build-shell.ts'],
    restoreMocks: true,
  },
});
