import { describe, expect, it, vi } from 'vitest';
import { createMainWindow } from '../src/window.js';

const made: { webPreferences: Record<string, unknown> }[] = [];
const opened: string[] = [];
const heard: Record<string, (event: { url: string; preventDefault(): void }) => void> = {};
let newWindow: (details: { url: string }) => { action: string } = () => ({ action: 'allow' });
vi.mock('electron', () => ({
  shell: { openExternal: async (url: string) => { opened.push(url); } },
  BrowserWindow: class {
    webContents = { on(name: string, f: (typeof heard)[string]): void { heard[name] = f; }, setWindowOpenHandler(handler: typeof newWindow): void { newWindow = handler; } };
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
    expect(preferences()).toMatchObject({ sandbox: true, nodeIntegration: false, contextIsolation: true, webSecurity: true });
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

  it.each(['will-navigate', 'will-redirect'])('PLT-11: on %s the server’s pages stay, a web or mail link goes to the system, and nothing else is opened', (event) => {
    let server = 'https://gom.example';
    createMainWindow({ preload: 'preload.cjs', icon: 'icon.png', allowed: () => [server] });
    const go = (url: string): { stopped: boolean; opened: string[] } => {
      let stopped = false;
      opened.length = 0;
      heard[event]!({ url, preventDefault: () => { stopped = true; } });
      return { stopped, opened: [...opened] };
    };
    expect(go('https://gom.example/settings')).toEqual({ stopped: false, opened: [] });
    for (const url of ['https://other.example/', 'mailto:a@example.com', 'https://gom.example.evil.example/']) expect(go(url)).toEqual({ stopped: true, opened: [url] });
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'gom://x']) expect(go(url)).toEqual({ stopped: true, opened: [] });
    // The server was changed: what counts is the one in use now.
    server = 'https://new.example';
    expect(go('https://gom.example/').stopped).toBe(true);
    expect(go('https://new.example/').stopped).toBe(false);
  });
});
