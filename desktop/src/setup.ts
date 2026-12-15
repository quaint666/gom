import { BrowserWindow } from 'electron';

export interface SetupDeps { file: string; preload: string; icon: string; parent: BrowserWindow | null }

/**
 * The server screen: where the address of the server is typed, on the first run and from "Change server". It is a file of the app's
 * own, with no script (its preload fills it in), and it never leaves that file.
 */
export function openSetupWindow(deps: SetupDeps): BrowserWindow {
  const win = new BrowserWindow({
    width: 460, height: 380, resizable: false, minimizable: false, maximizable: false, title: 'Gom', icon: deps.icon,
    ...(deps.parent === null ? {} : { parent: deps.parent }),
    webPreferences: { preload: deps.preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.removeMenu();
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  void win.loadFile(deps.file);
  return win;
}
