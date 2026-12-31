import { rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, Menu, app, dialog, ipcMain, session, shell, type IpcMainInvokeEvent } from 'electron';
import { parseAddress } from './address.js';
import { isToggleMute } from './command.js';
import { HIDDEN_FLAG, autostartPath, setAutostart } from './autostart.js';
import { handleFromPage, type Bridge } from './bridge.js';
import { createCallAlert } from './callalert.js';
import { clearServerCode, guardSession, installPages, loadBundle } from './intercept.js';
import { allowedOrigins, withEnvironment, type Config } from './config.js';
import { isSignInPage, mayUseBridge, needsRootWhenHidden } from './guard.js';
import { createLog } from './log.js';
import { REPORT_URL } from './report.js';
import { buildAppMenu } from './menu.js';
import { createNotifier } from './notify.js';
import { lockPermissions } from './permissions.js';
import { createPicker } from './picker.js';
import { callMessage, openMessage, settingsMessage, type Settings } from './protocol.js';
import { createShare, onWayland } from './screen.js';
import { createShareSound } from './sharesound.js';
import { createRig } from './soundrig.js';
import { openSetupWindow } from './setup.js';
import { listSources } from './sources.js';
import { AWAY_STATUSES, createRecovery, type Recovery } from './recovery.js';
import { isOfflineAddress, offlinePage } from './offline.js';
import { readConfig, tryWriteConfig, factsMemory } from './store.js';
import { STRINGS, pickLanguage } from './strings.js';
import { createTray, type AppTray } from './tray.js';
import { createMainWindow } from './window.js';

const CHANNEL = 'gom:desktop';

/** Closing the dialog of the first close with Escape is neither answer: Gom quits this once, and asks again next time. */
const DISMISSED = 2;

/**
 * Starts the app: one window onto the server's pages, a tray icon, notifications the page asks for, and the server screen when no
 * server is known. The state lives here, in one place: the config as the file holds it (`stored`) and as this run uses it
 * (`effective`, with `GOM_SERVER` over it, which is never written to the file). The window's pages are the app's own (`intercept.ts`).
 */
export function startShell(): void {
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  // Started only to mute a call, and no Gom is running: there is no call to mute, and nothing to open.
  if (isToggleMute(process.argv)) { app.quit(); return; }

  const here = import.meta.dirname;
  const language = pickLanguage(app.getLocale(), process.env['GOM_LANGUAGE']);
  const strings = STRINGS[language];
  const icon = join(here, 'assets', 'icon.png');
  const setupFile = join(here, 'setup.html');
  const setupUrl = pathToFileURL(setupFile).href;
  const pickerFile = join(here, 'picker.html');
  const configFile = join(app.getPath('userData'), 'config.json');
  // The pages the app carries. A run from source may name another folder (the tests do); the installed program never does.
  const bundle = loadBundle((app.isPackaged ? undefined : process.env['GOM_BUNDLE']) ?? join(here, 'web'));

  // The app's own log, in a folder that "Report a problem" opens (`log.ts`). Chromium's own log is not written: its lines carry
  // the server's address and conversation ids. The one an older version left is removed.
  const logsDir = app.getPath('logs');
  for (const old of ['chromium.log', 'chromium.log.1']) {
    try { rmSync(join(logsDir, old), { force: true }); } catch { /* not ours to remove: the app starts all the same */ }
  }
  const log = createLog(join(logsDir, 'gom.log'));
  log.write(`start version=${app.getVersion()} electron=${process.versions.electron} session=${process.env['XDG_SESSION_TYPE'] ?? 'unknown'} packaged=${String(app.isPackaged)}`);

  let stored = readConfig(configFile);
  let effective = withEnvironment(stored, process.env);
  let win: BrowserWindow | null = null;
  let recovery: Recovery | null = null;
  let setup: BrowserWindow | null = null;
  let tray: AppTray | null = null;
  let quitting = false;
  let leaving = false;
  let unread = 0;
  let pageTitle = 'Gom';

  const settings = (): Settings => ({ notifications: effective.notifications, level: effective.level, closeToTray: effective.closeToTray, startAtLogin: effective.startAtLogin });
  const keep = (patch: Partial<Config>): void => {
    stored = { ...stored, ...patch };
    effective = withEnvironment(stored, process.env);
    // A disk that is full or read-only must not throw a stack trace at the person: the choice holds until the app is closed.
    if (!tryWriteConfig(configFile, stored)) log.write('could not save the settings file');
  };

  /** Speaks to the page, and only to the server's own page. */
  const send = (message: string): void => {
    if (win === null || win.isDestroyed()) return;
    const frame = win.webContents.mainFrame;
    if (mayUseBridge(frame.origin, effective.server)) frame.send(CHANNEL, message);
  };
  let callActive = false;
  const retitle = (): void => { win?.setTitle(unread > 0 ? `(${unread}) ${pageTitle}` : pageTitle); };
  const quit = (): void => { quitting = true; app.quit(); };
  const showMain = (): void => {
    // The window can be gone while Gom still runs: opening it again then makes a new one.
    if (win === null) { if (app.isReady()) openMain(); return; }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };

  // Sharing the screen: our own picker on X11; on Wayland the system's dialog chooses (`screen.ts`).
  const wayland = onWayland(process.env);
  const pickSource = createPicker();
  const pickerWindow = { file: pickerFile, preload: join(here, 'preload-picker.cjs'), icon };
  // Sound with the share, from one app: asked after the screen is chosen, and only when the page can use it (`sharesound.ts`).
  const shareSound = createShareSound({
    rig: createRig({ own: () => new Set(app.getAppMetrics().map((m) => m.pid)) }),
    choose: (apps) => pickSource({
      ...pickerWindow, parent: win,
      words: { title: strings.soundTitle, screens: '', windows: strings.soundApps, cancel: strings.soundNone },
    }, apps),
    send: (message) => send(message),
  });
  const share = createShare({
    server: () => effective.server, wayland, sources: () => listSources(wayland), sound: () => shareSound.offer(),
    choose: (sources) => pickSource({
      ...pickerWindow, parent: win,
      words: { title: strings.pickerTitle, screens: strings.pickerScreens, windows: strings.pickerWindows, cancel: strings.pickerCancel },
    }, sources),
  });

  const notifier = createNotifier(icon, (conversation) => { showMain(); send(openMessage(conversation)); });
  // A call that rings while the window is not in front: an alert that stays until it is answered, declined or over (`callalert.ts`).
  const callAlert = createCallAlert({
    icon, strings, settings, act: (action) => send(callMessage(action)), raise: showMain,
    focused: () => win !== null && !win.isDestroyed() && win.isVisible() && win.isFocused(),
  });

  /**
   * The sign-in entry follows the choice, and opens to the tray only when that is where closing the window goes (else the window would
   * be hidden with no icon to find it by). Only the installed program is started this way: a run from source would start Electron bare.
   */
  const applyAutostart = (): void => {
    if (!app.isPackaged) return;
    const done = setAutostart(effective.startAtLogin, { file: autostartPath(process.env, homedir()), exec: process.execPath, hidden: effective.closeToTray });
    if (!done) log.write('could not change the start-at-sign-in entry');
  };

  /** A choice changed (in Settings, the tray or the menu): kept, shown everywhere, and told to the page. */
  const change = (patch: Partial<Settings>): Settings => {
    keep(patch);
    if (patch.startAtLogin !== undefined || patch.closeToTray !== undefined) applyAutostart();
    if (patch.notifications === false) notifier.clearAll();
    tray?.refresh(settings(), unread);
    Menu.setApplicationMenu(menu());
    return settings();
  };
  const changeAndTell = (patch: Partial<Settings>): void => send(settingsMessage(change(patch)));

  const bridge: Bridge = {
    version: app.getVersion(),
    settings,
    change,
    show: notifier.show,
    clear: notifier.clear,
    unread(count) { unread = count; tray?.refresh(settings(), count); retitle(); },
    hello: (version) => shareSound.pageSays(version),
    soundOff: () => { void shareSound.stop(); },
    call(state) { callActive = state.s === 'active'; callAlert.update(state); tray?.setCall({ active: state.s === 'active', muted: state.muted }); },
    send,
  };

  /** "Report a problem": says what the log holds, and offers its folder and the issues page; nothing is sent by the app. */
  const report = (): void => {
    const options = { type: 'info' as const, title: 'Gom', message: strings.reportTitle, detail: strings.reportDetail,
      buttons: [strings.reportLogs, strings.reportIssues, strings.reportCancel], defaultId: 0, cancelId: 2, noLink: true };
    void (win === null ? dialog.showMessageBox(options) : dialog.showMessageBox(win, options)).then(({ response }) => {
      if (response === 0) void shell.openPath(logsDir);
      else if (response === 1) void shell.openExternal(REPORT_URL);
    });
  };

  const menu = (): Menu => buildAppMenu({
    strings, settings: settings(), devtools: process.env['GOM_DEVTOOLS'] === '1',
    setKeepRunning: (on) => changeAndTell({ closeToTray: on }), setStartAtLogin: (on) => changeAndTell({ startAtLogin: on }),
    changeServer: () => openSetup(), report, quit,
  });

  /** The window's close button, Alt+F4 and the like: hides it to the tray, or quits, as the person chose (asked once, the first time). */
  async function leave(): Promise<void> {
    if (win === null || leaving) return;
    leaving = true;
    try {
      if (!effective.closeAsked) {
        const { response } = await dialog.showMessageBox(win, {
          type: 'question', title: 'Gom', message: strings.closeTitle, detail: strings.closeDetail,
          buttons: [strings.closeKeep, strings.closeQuit], defaultId: 0, cancelId: DISMISSED, noLink: true,
        });
        if (response === DISMISSED) { quit(); return; }
        changeAndTell({ closeToTray: response === 0 });
        keep({ closeAsked: true });
      }
      if (!effective.closeToTray) { quit(); return; }
      win.hide();
      // Only the chats, contacts and settings hold the live connection that announces messages and rings calls.
      if (needsRootWhenHidden(win.webContents.getURL(), effective.server)) go(win);
    } finally { leaving = false; }
  }

  /** Started at sign-in (`--hidden`): the first window opens to the tray, but only where closing it goes to the tray too. */
  let firstOpen = true;
  let hideNow = false;
  /** Where the first load goes after the server's address, when it was pasted as an invite (`/join/...`); forgotten once a page has loaded. */
  let landing = '';

  /** The window's interception is on: nothing of the server's is loaded before. */
  let guarded: Promise<boolean> = Promise.resolve(false);
  /** The page's process ended, or interception did: the next load is in a new window, as a reload in this one can hang. */
  let spoiled = false;

  /** Loads the server's page in the window, once the window answers its requests itself. */
  function go(target: BrowserWindow): void {
    void guarded.then((ok) => {
      if (ok && effective.server !== null && !target.isDestroyed()) void target.loadURL(effective.server + landing).catch(() => undefined);
    });
  }

  /** Takes the window away without that counting as closing it. */
  function discard(): boolean {
    if (win === null) return false;
    const old = win;
    const visible = old.isVisible();
    old.removeAllListeners('closed');
    old.destroy();
    win = null;
    forgetPage();
    return visible;
  }

  /** What the page that is gone had going. */
  const forgetPage = (): void => { void shareSound.stop(); bridge.call({ s: 'none', name: '', video: false, muted: false }); };

  function createWindow(server: string): BrowserWindow {
    const created = createMainWindow({ preload: join(here, 'preload.cjs'), icon, allowed: () => allowedOrigins(effective) });
    win = created;
    spoiled = false;
    created.once('ready-to-show', () => { if (!hideNow) created.show(); });
    // The window fills again by itself when its page's process dies or the server cannot be reached (`recovery.ts`).
    const web = created.webContents;
    const mine = recovery ??= createRecovery({
      load: () => {
        if (win === null || win.isDestroyed()) return;
        if (!spoiled) { go(win); return; }
        const visible = discard();
        if (effective.server !== null) { go(createWindow(effective.server)); if (visible) showMain(); }
      },
      showOffline: (waitMs) => {
        if (effective.server !== null && win !== null && !win.isDestroyed()) {
          void win.loadURL(offlinePage({
            lang: language, title: strings.offlineTitle, networkTitle: strings.offlineNetworkTitle, networkLead: strings.offlineNetworkLead,
            serverTitle: strings.offlineServerTitle, serverLead: strings.offlineServerLead, retry: strings.offlineRetry,
            changeServer: strings.trayChangeServer, waiting: strings.offlineWaiting, trying: strings.offlineTrying,
          }, effective.server, waitMs / 1000)).catch(() => undefined);
        }
      },
    });
    web.on('render-process-gone', (_event, details) => { log.write(`page process ended: ${details.reason}`); spoiled ||= details.reason !== 'clean-exit'; mine.renderGone(details.reason); });
    web.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => { if (isMainFrame && code !== -3) log.write(`page did not load: error ${String(code)}`); mine.loadFailed(code, isMainFrame); });
    // An answer that says the server is away (Cloudflare's 530 with the tunnel down, 502 with the app down) loads fine, so it is told apart here.
    web.on('did-frame-navigate', (_event, url, status, _text, isMainFrame) => {
      if (!isMainFrame || effective.server === null || !url.startsWith(effective.server)) return;
      if (AWAY_STATUSES.includes(status)) log.write(`the server answered ${String(status)}`);
      mine.answered(status);
    });
    // A call's page objects to being left, which would otherwise cancel Quit without a word.
    web.on('will-prevent-unload', (event) => { if (quitting) event.preventDefault(); });
    // Signed out (here or from another device): the count and the notifications, with their words, are the last person's.
    web.on('did-navigate', (_event, url) => { if (isSignInPage(url, effective.server)) { bridge.unread(0); notifier.clearAll(); } });
    // Only the server's own page counts as loaded: the app's "cannot connect" page loads fine, and must not reset the waits.
    web.on('did-finish-load', () => { if (effective.server !== null && web.getURL().startsWith(effective.server)) { landing = ''; mine.loaded(); } });
    created.on('close', (event) => { if (!quitting) { event.preventDefault(); void leave(); } });
    created.on('closed', () => { win = null; recovery?.stop(); recovery = null; forgetPage(); });
    // A page that loads again (a reload, another address) has ended its share, and with it the sound made for it.
    created.webContents.on('did-start-navigation', (_event, _url, inPlace, isMainFrame) => { if (isMainFrame && !inPlace) forgetPage(); });
    created.on('page-title-updated', (event, title) => { event.preventDefault(); pageTitle = title; retitle(); });

    const pages = created.webContents.session;
    guarded = clearServerCode(pages, server)
      .then(() => installPages(created, {
        server, bundle, fetch: (url, init) => pages.fetch(url, init), log: (line) => log.write(line),
        memory: factsMemory(join(app.getPath('userData'), 'server-facts.json'), server),
        // After the page has finished, which would otherwise count as the server answering.
        onAway: (status) => {
          if (win !== created) return;
          if (created.webContents.isLoading()) created.webContents.once('did-stop-loading', () => mine.answered(status));
          else mine.answered(status);
        },
        onLost: () => { if (quitting || win !== created) return; log.write('the pages are no longer answered by the app'); spoiled = true; mine.renderGone('lost'); },
      }))
      // Nothing is loaded into a window that cannot be guarded: the "cannot connect" page shows, and a new window is tried.
      .then(() => true, (error: unknown) => {
        log.write(`could not guard the window: ${error instanceof Error ? error.name : 'error'}`);
        spoiled = true;
        if (win === created) mine.loadFailed(-2, true);
        return false;
      });
    return created;
  }

  function openMain(): void {
    if (effective.server === null) return;
    hideNow = firstOpen && process.argv.includes(HIDDEN_FLAG) && effective.closeToTray;
    firstOpen = false;
    go(win ?? createWindow(effective.server));
    if (!hideNow) showMain();
  }

  function openSetup(): void {
    if (setup !== null) { setup.focus(); return; }
    const opened = openSetupWindow({ file: setupFile, preload: join(here, 'preload-setup.cjs'), icon, parent: win });
    setup = opened;
    opened.on('closed', () => { setup = null; if (win === null) app.quit(); });
  }

  const fromSetup = (event: IpcMainInvokeEvent): boolean => event.senderFrame?.url === setupUrl;
  ipcMain.handle('setup:words', (event) => (!fromSetup(event) ? null : {
    title: strings.setupTitle, lead: strings.setupLead, label: strings.setupLabel, hint: strings.setupHint, save: strings.setupSave,
    errors: strings.setupErrors, current: effective.server ?? '',
  }));
  ipcMain.handle('setup:save', (event, input: unknown) => {
    if (!fromSetup(event)) return { ok: false, reason: 'invalid' };
    const address = parseAddress(typeof input === 'string' ? input : '');
    if (!address.ok) return address;
    // Another server needs a window of its own: what answers its pages is set up for one origin.
    if (address.origin !== effective.server) { recovery?.stop(); recovery = null; discard(); }
    keep({ server: address.origin });
    landing = address.invite ?? '';
    setup?.close();
    openMain();
    return { ok: true };
  });

  // The "cannot connect" page's two buttons: only from that page, in the window's main frame.
  ipcMain.on('gom:offline', (event, what: unknown) => {
    if (win === null || event.senderFrame !== win.webContents.mainFrame || !isOfflineAddress(event.senderFrame?.url ?? '')) return;
    if (what === 'retry') recovery?.retryNow();
    else if (what === 'server') openSetup();
  });

  // Only the server's own page may speak to the app; a sign-in page that is also allowed to load, or any other page, is not heard.
  ipcMain.on(CHANNEL, (event, data: unknown) => {
    if (mayUseBridge(event.senderFrame?.origin ?? null, effective.server)) handleFromPage(bridge, data);
  });

  // `gom-desktop --toggle-mute` (a key bound by the person in the desktop's own settings) presses the call's Mute button and shows nothing.
  app.on('second-instance', (_event, argv) => { if (!isToggleMute(argv)) showMain(); else if (callActive) send(callMessage('mute')); });
  app.on('before-quit', () => { quitting = true; notifier.clearAll(); callAlert.clear(); void shareSound.stop(); });
  // Closing the window hides it or quits through `leave`; the app is not ended by the last window closing.
  app.on('window-all-closed', () => undefined);

  void app.whenReady().then(() => {
    void shareSound.clean();
    if (effective.startAtLogin) applyAutostart();   // follows the program if it was moved or updated
    lockPermissions(session.defaultSession, () => effective.server, share);
    guardSession(session.defaultSession, { server: () => effective.server, version: app.getVersion(), log: (line) => log.write(line) });
    Menu.setApplicationMenu(menu());
    tray = createTray({
      icon, strings, open: showMain, changeServer: openSetup, report, quit, callAction: (action) => send(callMessage(action)),
      setNotifications: (on) => changeAndTell({ notifications: on }), setKeepRunning: (on) => changeAndTell({ closeToTray: on }),
      setStartAtLogin: (on) => changeAndTell({ startAtLogin: on }),
    }, settings());
    if (effective.server === null) openSetup(); else openMain();
  });
}
