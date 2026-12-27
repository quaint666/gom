import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STRINGS } from '../src/strings.js';

// The shell's own wiring, against a stand-in Electron: what the person does (quit, close, start again), what the page says, and what
// the windows and notifications then do. What the real Electron does with it is the launch test's part.
const SERVER = 'https://gom.example';

const world = vi.hoisted(() => ({
  dir: '', windows: [] as any[], switches: [] as string[], notes: [] as any[], app: null as any, ipc: null as any, trayMenu: [] as any[],
  /** What was given to the pages' guards. */
  cleared: [] as any[],
  /** The page objects to being unloaded, as it does while a call is on. */
  holds: false,
  /** Whether the window has the focus, what the dialogs asked and are answered with, what the system was handed, and what the page was told. */
  focused: false, asked: [] as any[], answer: (_options: any): number | Promise<number> => 0, handed: [] as string[], told: [] as any[],
  handlers: new Map<string, (event: any, ...args: unknown[]) => any>(),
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
      mainFrame: { origin: SERVER, url: '', send: (_channel: string, message: string) => { world.told.push(JSON.parse(message)); } }, session: defaultSession,
      debugger: Object.assign(new Emitter(), { attach: () => undefined, sendCommand: async () => ({}) }),
    });
    constructor() { super(); world.windows.push(this); }
    // The empty page the guard is set up on is not a load anyone asked for.
    loadURL(url: string) { if (url !== 'about:blank') { this.url = url; this.loads.push(url); } return Promise.resolve(); }
    destroy() { this.destroyed = true; this.emit('closed'); }
    show() { this.visible = true; } hide() { this.visible = false; } focus() {} restore() {}
    isDestroyed() { return this.destroyed; } isMinimized() { return false; } isVisible() { return this.visible; } isFocused() { return world.focused; }
    removeMenu() {} loadFile(file: string) { this.url = file; return Promise.resolve(); }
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
  world.ipc = Object.assign(new Emitter(), { handle: (channel: string, f: any) => { world.handlers.set(channel, f); } });
  return {
    app, BrowserWindow, Notification, Tray, ipcMain: world.ipc,
    Menu: { buildFromTemplate: (t: unknown) => t, setApplicationMenu: () => undefined },
    nativeImage: { createFromPath: () => ({}) }, dialog: { showMessageBox: async (...args: any[]) => { const options = args.at(-1); world.asked.push(options); return { response: await world.answer(options) }; } },
    shell: { openPath: async (path: string) => { world.handed.push(path); }, openExternal: async (url: string) => { world.handed.push(url); } },
    session: { defaultSession },
  };
});

beforeEach(() => {
  world.dir = mkdtempSync(join(tmpdir(), 'gom-shell-'));
  world.windows = []; world.switches = []; world.notes = []; world.trayMenu = []; world.holds = false;
  world.focused = false; world.asked = []; world.answer = () => 0; world.handed = []; world.told = []; world.handlers.clear();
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

const config = (values: object): void => writeFileSync(join(world.dir, 'userData', 'config.json'), JSON.stringify({ server: SERVER, ...values }));
const saved = (): any => JSON.parse(readFileSync(join(world.dir, 'userData', 'config.json'), 'utf8'));

describe('closing the window', () => {
  it('PLT-19: asks the first time, hides to the tray when that is chosen, and does not ask again', async () => {
    config({});
    const win = await start();
    win.visible = true;
    win.close();
    await settled();
    expect(world.asked).toHaveLength(1);
    expect([win.visible, win.destroyed]).toEqual([false, false]);
    expect(saved()).toMatchObject({ closeAsked: true, closeToTray: true });
    win.visible = true;
    win.close();
    await settled();
    expect(world.asked).toHaveLength(1);
    expect(win.visible).toBe(false);
  });

  it('PLT-19: quits when that is chosen, and from then on', async () => {
    config({});
    world.answer = () => 1;
    const win = await start();
    win.close();
    await settled();
    expect(win.destroyed).toBe(true);
    expect(saved()).toMatchObject({ closeAsked: true, closeToTray: false });
  });

  it('PLT-19: an unanswered question quits this once and is asked again next time', async () => {
    config({});
    world.answer = () => 2;
    const win = await start();
    win.close();
    await settled();
    expect(win.destroyed).toBe(true);
    expect(saved().closeAsked).not.toBe(true);
  });

  it('PLT-19: pressing close again while it asks does not ask twice', async () => {
    config({});
    let answer: (n: number) => void = () => undefined;
    world.answer = () => new Promise<number>((r) => { answer = r; });
    const win = await start();
    win.close();
    win.close();
    expect(world.asked).toHaveLength(1);
    answer(0);
    await settled();
    expect(win.destroyed).toBe(false);
  });
});

describe('started at sign-in', () => {
  const argv = process.argv;
  afterEach(() => { process.argv = argv; });
  const opens = async (closeToTray: boolean, flags: string[]) => {
    config({ closeAsked: true, closeToTray });
    process.argv = [...argv, ...flags];
    const win = await start();
    win.emit('ready-to-show');
    return win;
  };

  it('PLT-19: opens in the tray where closing goes there too, and comes out when Gom is started again', async () => {
    const win = await opens(true, ['--hidden']);
    expect(win.visible).toBe(false);
    world.app.emit('second-instance', {}, []);
    expect(win.visible).toBe(true);
  });

  it('PLT-19: is shown where closing the window quits, or it could not be found again', async () => {
    expect((await opens(false, ['--hidden'])).visible).toBe(true);
  });

  it('PLT-19: is shown when the person starts it', async () => {
    expect((await opens(true, [])).visible).toBe(true);
  });
});

describe('a call and the notifications', () => {
  const ringing = { t: 'call', s: 'incoming', name: 'Mẹ', video: false, muted: false };

  it('PLT-22: rings with a notification only while the window is not in front', async () => {
    const win = await start();
    [win.visible, world.focused] = [true, true];
    say(ringing);
    expect(world.notes).toHaveLength(0);
    say({ ...ringing, s: 'none' });
    world.focused = false;
    say(ringing);
    expect(world.notes).toHaveLength(1);
    say({ ...ringing, s: 'none' });
    expect(world.notes[0].closed).toBe(true);
    // Hidden in the tray it may still say it has the focus.
    [win.visible, world.focused] = [false, true];
    say(ringing);
    expect(world.notes).toHaveLength(2);
  });

  it('PLT-22: --toggle-mute presses Mute in a call and nothing outside one', async () => {
    const win = await start();
    win.visible = false;
    world.told = [];
    world.app.emit('second-instance', {}, ['gom-desktop', '--toggle-mute']);
    expect(world.told).toEqual([]);
    say({ ...ringing, s: 'active' });
    world.app.emit('second-instance', {}, ['gom-desktop', '--toggle-mute']);
    expect(world.told).toEqual([{ t: 'call', do: 'mute' }]);
    expect(win.visible).toBe(false);
  });

  it('PLT-12: turned off, the ones on screen go, the choice is kept, and the page is told', async () => {
    await start();
    say({ t: 'notify', c: 'c1', title: 'Minh', body: 'words' });
    say({ t: 'set', level: 'name' });
    expect(world.notes[0].closed).toBe(false);
    say({ t: 'set', notifications: false });
    expect(world.notes[0].closed).toBe(true);
    expect(saved()).toMatchObject({ notifications: false, level: 'name' });
    expect(world.told.at(-1)).toMatchObject({ t: 'settings', notifications: false });
    expect(world.trayMenu.find((item) => item.type === 'checkbox').checked).toBe(false);
  });
});

describe('who may speak to the app', () => {
  const setupUrl = new URL('../src/setup.html', import.meta.url).href;
  const ask = (channel: string, url: string, ...args: unknown[]) => world.handlers.get(channel)!({ senderFrame: { url } }, ...args);

  it('PLT-11: a page of another site is not heard', async () => {
    await start();
    for (const origin of ['https://evil.example', 'https://gom.example.evil.example', 'null']) {
      world.ipc.emit('gom:desktop', { senderFrame: { origin } }, JSON.stringify({ t: 'notify', c: 'c1', title: 'Minh', body: 'x' }));
    }
    world.ipc.emit('gom:desktop', { senderFrame: null }, JSON.stringify({ t: 'notify', c: 'c1', title: 'Minh', body: 'x' }));
    expect(world.notes).toHaveLength(0);
  });

  it('PLT-11: only the app’s own server screen may read or change the address', async () => {
    await start();
    for (const url of [`${SERVER}/`, 'file:///tmp/setup.html', `${setupUrl}?x`]) {
      expect(ask('setup:words', url)).toBeNull();
      expect(ask('setup:save', url, 'https://evil.example')).toMatchObject({ ok: false });
    }
    expect(saved().server).toBe(SERVER);
    expect(world.windows).toHaveLength(1);
    expect(ask('setup:words', setupUrl)).toMatchObject({ current: SERVER });
  });

  it('PLT-11: a new address is kept and opened in a window of its own, at the invite it came with; a refused one changes nothing', async () => {
    const win = await start();
    expect(ask('setup:save', setupUrl, 'http://other.example')).toEqual({ ok: false, reason: 'insecure' });
    expect(ask('setup:save', setupUrl, 42)).toEqual({ ok: false, reason: 'empty' });
    expect(win.destroyed).toBe(false);
    const invite = `/join/#${'a'.repeat(43)}`;
    expect(ask('setup:save', setupUrl, `https://other.example${invite}`)).toEqual({ ok: true });
    await settled();
    expect(saved().server).toBe('https://other.example');
    expect(win.destroyed).toBe(true);
    expect(world.windows.at(-1).loads).toEqual([`https://other.example${invite}`]);
  });

  it('PLT-20: the buttons of the "cannot connect" page work from that page in the window’s own frame alone', async () => {
    const win = await start();
    const press = (frame: object, what: string): void => { world.ipc.emit('gom:offline', { senderFrame: frame }, what); };
    const main = win.webContents.mainFrame;
    main.url = `${SERVER}/`;
    win.loads.length = 0;
    press(main, 'retry');
    press({ url: 'data:text/html;charset=utf-8,x' }, 'retry');
    press({ url: 'data:text/html;charset=utf-8,x' }, 'server');
    press(main, 'server');
    await settled();
    expect(win.loads).toEqual([]);
    expect(world.windows).toHaveLength(1);
    main.url = 'data:text/html;charset=utf-8,x';
    press(main, 'retry');
    await settled();
    expect(win.loads).toEqual([SERVER]);
    press(main, 'server');
    expect(world.windows).toHaveLength(2);
  });

  it('PLT-20: a server that answers that it is away brings up the app’s own page, and one that answers otherwise does not', async () => {
    const win = await start();
    const answered = (url: string, status: number, main = true): void => { win.webContents.emit('did-frame-navigate', {}, url, status, '', main); };
    win.loads.length = 0;
    for (const [url, status, main] of [[`${SERVER}/`, 200, true], [`${SERVER}/`, 404, true], [`${SERVER}/`, 502, false], ['https://login.example/', 502, true]] as const) answered(url, status, main);
    expect(win.loads).toEqual([]);
    answered(`${SERVER}/`, 530);
    expect(win.loads).toHaveLength(1);
    expect(win.loads[0]).toMatch(/^data:text\/html/);
  });
});

describe('"Report a problem"', () => {
  it('PLT-13: opens the log’s folder or the issue page as chosen, and does nothing by itself', async () => {
    await start();
    const report = async (response: number): Promise<string[]> => {
      world.answer = () => response;
      world.handed = [];
      world.trayMenu.find((item) => item.label === STRINGS.en.menuReport).click();
      await settled();
      return world.handed;
    };
    expect(await report(0)).toEqual([join(world.dir, 'logs')]);
    expect(await report(1)).toEqual(['https://github.com/quaint666/gom/issues/new']);
    expect(await report(2)).toEqual([]);
  });
});
