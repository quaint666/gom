import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The shell's own wiring, against a stand-in Electron: what the person does (quit, close, start again), what the page says, and what
// the windows and notifications then do. What the real Electron does with it is the launch test's part.
const SERVER = 'https://gom.example';

const world = vi.hoisted(() => ({
  dir: '', windows: [] as any[], switches: [] as string[], notes: [] as any[], app: null as any, ipc: null as any, trayMenu: [] as any[],
  /** What was given to the pages' guards. */
  cleared: [] as any[],
  /** The page objects to being unloaded, as it does while a call is on. */
  holds: false,
}));

vi.mock('../src/soundrig.js', () => ({ createRig: () => ({ clean: async () => undefined, stop: async () => undefined }) }));
vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  const app = Object.assign(new Emitter(), {
    commandLine: { appendSwitch: (name: string) => { world.switches.push(name); } },
    requestSingleInstanceLock: () => true, getLocale: () => 'en', getPath: (name: string) => join(world.dir, name),
    getVersion: () => '0.0.0', isPackaged: false, isReady: () => true, whenReady: () => Promise.resolve(), getAppMetrics: () => [],
    quit() { app.emit('before-quit'); for (const w of [...world.windows]) if (!w.destroyed) w.close(); },
  });
  const defaultSession = {
    setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setDisplayMediaRequestHandler() {},
    webRequest: { onBeforeSendHeaders() {}, onHeadersReceived() {} },
    clearStorageData: async (options: unknown) => { world.cleared.push(options); },
  };
  class BrowserWindow extends Emitter {
    destroyed = false; visible = false; url = ''; loads: string[] = []; title = '';
    webContents = Object.assign(new Emitter(), {
      setWindowOpenHandler: () => undefined, getURL: () => this.url,
      mainFrame: { origin: SERVER, send: () => undefined }, session: defaultSession,
      debugger: Object.assign(new Emitter(), { attach: () => undefined, sendCommand: async () => ({}) }),
    });
    constructor() { super(); world.windows.push(this); }
    // The empty page the guard is set up on is not a load anyone asked for.
    loadURL(url: string) { if (url !== 'about:blank') { this.url = url; this.loads.push(url); } return Promise.resolve(); }
    destroy() { this.destroyed = true; this.emit('closed'); }
    show() { this.visible = true; } hide() { this.visible = false; } focus() {} restore() {}
    isDestroyed() { return this.destroyed; } isMinimized() { return false; } isVisible() { return this.visible; } isFocused() { return false; }
    setTitle(title: string) { this.title = title; }
    close() {
      let kept = false;
      this.emit('close', { preventDefault: () => { kept = true; } });
      if (kept) return;
      if (world.holds) {
        let overruled = false;
        this.webContents.emit('will-prevent-unload', { preventDefault: () => { overruled = true; } });
        if (!overruled) return;
      }
      this.destroyed = true;
      this.emit('closed');
    }
  }
  class Notification extends Emitter {
    closed = false;
    constructor(public options: { title: string; body: string; silent: boolean }) { super(); world.notes.push(this); }
    static isSupported() { return true; }
    show() {} close() { this.closed = true; }
  }
  class Tray extends Emitter {
    setToolTip() {} setContextMenu(menu: any[]) { world.trayMenu = menu; }
  }
  world.app = app;
  world.ipc = Object.assign(new Emitter(), { handle: () => undefined });
  return {
    app, BrowserWindow, Notification, Tray, ipcMain: world.ipc,
    Menu: { buildFromTemplate: (t: unknown) => t, setApplicationMenu: () => undefined },
    nativeImage: { createFromPath: () => ({}) }, dialog: {}, shell: {},
    session: { defaultSession },
  };
});

beforeEach(() => {
  world.dir = mkdtempSync(join(tmpdir(), 'gom-shell-'));
  world.windows = []; world.switches = []; world.notes = []; world.trayMenu = []; world.holds = false;
  mkdirSync(join(world.dir, 'userData'), { recursive: true });
  writeFileSync(join(world.dir, 'userData', 'config.json'), JSON.stringify({ server: SERVER, closeAsked: true, closeToTray: true }));
  vi.stubEnv('GOM_SERVER', '');
  world.cleared = [];
  writeFileSync(join(world.dir, 'bundle.json'), JSON.stringify({ files: [], terms: '2026-01-01' }));
  vi.stubEnv('GOM_BUNDLE', world.dir);
  vi.resetModules();
});
afterEach(() => { world.app?.removeAllListeners(); world.ipc?.removeAllListeners(); vi.unstubAllEnvs(); rmSync(world.dir, { recursive: true, force: true }); });

async function start(): Promise<any> {
  const { startShell } = await import('../src/shell.js');
  startShell();
  await settled();
  return world.windows[0];
}
const settled = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const quitFromTray = (): void => world.trayMenu.find((item) => item.label === 'Quit').click();
const say = (message: object): void => { world.ipc.emit('gom:desktop', { senderFrame: { origin: SERVER } }, JSON.stringify(message)); };
const at = (win: any, path: string): void => { win.url = SERVER + path; win.loads.length = 0; };

describe('the app\'s log folder', () => {
  it('PLT-13: keeps no log of Chromium\'s, and removes the one an older version left', async () => {
    const logs = join(world.dir, 'logs');
    mkdirSync(logs);
    writeFileSync(join(logs, 'chromium.log'), `source: ${SERVER}/c/1`);
    writeFileSync(join(logs, 'chromium.log.1'), 'older');
    await start();
    expect(existsSync(join(logs, 'chromium.log'))).toBe(false);
    expect(existsSync(join(logs, 'chromium.log.1'))).toBe(false);
    expect(world.switches).not.toContain('enable-logging');
    expect(world.switches).not.toContain('log-file');
  });
});

describe('quitting while the page holds on (a call)', () => {
  it('PLT-19: Quit closes the window all the same', async () => {
    const win = await start();
    world.holds = true;
    quitFromTray();
    expect(win.destroyed).toBe(true);
  });

  it('PLT-19: without Quit, the page keeps its say', async () => {
    const win = await start();
    let overruled = false;
    win.webContents.emit('will-prevent-unload', { preventDefault: () => { overruled = true; } });
    expect(overruled).toBe(false);
  });

  it('PLT-19: starting Gom again opens a window when the old one is gone', async () => {
    const win = await start();
    win.destroyed = true;
    win.emit('closed');
    world.app.emit('second-instance', {}, []);
    await settled();
    expect(world.windows).toHaveLength(2);
    expect(world.windows[1].loads).toEqual([SERVER]);
    expect(world.windows[1].visible).toBe(true);
  });
});

describe('the pages the app carries', () => {
  it('PLT-47: takes away what an earlier version kept of the server\'s code, before the server is loaded', async () => {
    const win = await start();
    expect(world.cleared).toEqual([{ origin: SERVER, storages: ['serviceworkers', 'cachestorage'] }]);
    expect(win.loads).toEqual([SERVER]);
  });

  it('PLT-47: loads nothing into a window it could not guard, and says it cannot connect', async () => {
    const win = await start();
    win.destroyed = true;
    win.emit('closed');
    const proto = Object.getPrototypeOf(win);
    const load = proto.loadURL;
    vi.spyOn(proto, 'loadURL').mockImplementation(function (this: any, ...args: unknown[]) {
      const url = String(args[0]);
      return url === 'about:blank' ? Promise.reject(new Error('no page process')) : load.call(this, url);
    });
    world.app.emit('second-instance', {}, []);
    await settled();
    await settled();
    expect(world.windows[1].loads).toHaveLength(1);
    expect(world.windows[1].loads[0]).toMatch(/^data:text\/html/);
  });

  it('PLT-20: after its page\'s process dies, loads it again in a new window', async () => {
    vi.useFakeTimers();
    try {
      const { startShell } = await import('../src/shell.js');
      startShell();
      await vi.advanceTimersByTimeAsync(0);
      const first = world.windows[0];
      first.webContents.emit('render-process-gone', {}, { reason: 'killed' });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(first.destroyed).toBe(true);
      expect(world.windows).toHaveLength(2);
      expect(world.windows[1].loads).toEqual([SERVER]);
    } finally { vi.useRealTimers(); }
  });
});

describe('closing to the tray', () => {
  it('PLT-21: goes back to the chats from a page that holds no connection', async () => {
    const win = await start();
    for (const path of ['/privacy', '/help', '/whatsnew', '/groups/new']) {
      at(win, path);
      win.close();
      await settled();
      expect(win.loads, path).toEqual([SERVER]);
    }
  });

  it('PLT-21: leaves the chats, contacts, settings and the signed-out pages where they are', async () => {
    const win = await start();
    for (const path of ['/', '/c/11111111-1111-4111-8111-111111111111', '/friends', '/settings', '/settings/sessions', '/sign-in', '/sign-up', '/join/', '/reset/']) {
      at(win, path);
      win.close();
      expect(win.loads, path).toEqual([]);
    }
  });
});

describe('signed out', () => {
  // no requirement: what a signed-out app still shows
  it('takes away the unread count and the notifications once the window is on the sign-in page', async () => {
    const win = await start();
    win.webContents.emit('did-navigate', {}, `${SERVER}/`);
    win.emit('page-title-updated', { preventDefault() {} }, 'Gom');
    say({ t: 'unread', n: 3 });
    say({ t: 'notify', c: 'c1', title: 'Minh', body: 'words' });
    expect(win.title).toBe('(3) Gom');
    expect(world.notes[0].closed).toBe(false);
    win.webContents.emit('did-navigate', {}, `${SERVER}/sign-in`);
    expect(win.title).toBe('Gom');
    expect(world.notes[0].closed).toBe(true);
  });
});

describe('a notification the page asks to be quiet', () => {
  it('NOT-5: is shown without sound, and any other one with it', async () => {
    await start();
    say({ t: 'notify', c: 'c1', title: 'Minh', body: 'words' });
    say({ t: 'notify', c: 'c1', title: 'Minh', body: 'taken back', quiet: true });
    expect(world.notes.map((n) => n.options.silent)).toEqual([false, true]);
  });
});
