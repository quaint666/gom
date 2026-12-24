import { describe, expect, it, vi } from 'vitest';
import { createMainWindow } from '../src/window.js';

const made: { webPreferences: Record<string, unknown> }[] = [];
const opened: string[] = [];
let newWindow: (details: { url: string }) => { action: string } = () => ({ action: 'allow' });
vi.mock('electron', () => ({
  shell: { openExternal: async (url: string) => { opened.push(url); } },
  BrowserWindow: class {
    webContents = { on(): void { /* navigation */ }, setWindowOpenHandler(handler: typeof newWindow): void { newWindow = handler; } };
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
  // no requirement: a link to Gom itself in a message
  it('opens a link to the server\'s own pages in the system\'s browser, never in a new window of the app\'s', () => {
    createMainWindow({ preload: 'preload.cjs', icon: 'icon.png', allowed: () => ['https://gom.example'] });
    expect(newWindow({ url: 'https://gom.example/join/#token' })).toEqual({ action: 'deny' });
    expect(opened).toEqual(['https://gom.example/join/#token']);
    opened.length = 0;
    expect(newWindow({ url: 'file:///etc/passwd' })).toEqual({ action: 'deny' });
    expect(opened).toEqual([]);
  });
});
