import { describe, expect, it, vi } from 'vitest';
import { createMainWindow } from '../src/window.js';

const made: { webPreferences: Record<string, unknown> }[] = [];
vi.mock('electron', () => ({
  shell: {},
  BrowserWindow: class {
    webContents = { on(): void { /* navigation */ }, setWindowOpenHandler(): void { /* new windows */ } };
    constructor(options: { webPreferences: Record<string, unknown> }) { made.push(options); }
  },
}));

// What Electron is asked for; how Electron keeps it is its own matter.
describe('the window onto the server\'s pages', () => {
  const preferences = (): Record<string, unknown> => { createMainWindow({ preload: 'preload.cjs', icon: 'icon.png', allowed: () => [] }); return made.at(-1)!.webPreferences; };
  it('PLT-21: keeps the page\'s timers at full speed while hidden', () => {
    expect(preferences()['backgroundThrottling']).toBe(false);
  });
  it('PLT-19: is sandboxed, with no Node', () => {
    expect(preferences()).toMatchObject({ sandbox: true, nodeIntegration: false, contextIsolation: true });
  });
});
