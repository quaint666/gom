import { BrowserWindow, shell } from 'electron';
import { decideNavigation } from './guard.js';

export interface MainWindowDeps {
  preload: string;
  icon: string;
  /** The origins whose pages may load here; read at each navigation, as the server can be changed. */
  allowed(): string[];
}

/**
 * The window that shows the server's pages: sandboxed, without Node, and kept to the allowed origins. Web and mail links elsewhere
 * go to the system, a new window is never opened, and anything else is refused (`guard.ts`).
 */
export function createMainWindow(deps: MainWindowDeps): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 360, minHeight: 480, show: false, title: 'Gom', icon: deps.icon,
    // Timers are not slowed while the window is hidden in the tray: the page's live connection is what announces new messages.
    webPreferences: { preload: deps.preload, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false },
  });
  const web = win.webContents;
  const route = (url: string, stop: () => void): void => {
    const decision = decideNavigation(url, deps.allowed());
    if (decision === 'allow') return;
    stop();
    if (decision === 'external') void shell.openExternal(url);
  };
  web.on('will-navigate', (event) => route(event.url, () => event.preventDefault()));
  web.on('will-redirect', (event) => route(event.url, () => event.preventDefault()));
  web.setWindowOpenHandler(({ url }) => {
    if (decideNavigation(url, deps.allowed()) === 'external') void shell.openExternal(url);
    return { action: 'deny' };
  });
  return win;
}
