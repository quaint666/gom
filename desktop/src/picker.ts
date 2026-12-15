import { BrowserWindow, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { pathToFileURL } from 'node:url';
import type { Source } from './screen.js';

export interface PickerWords { title: string; screens: string; windows: string; cancel: string }
export interface PickerDeps { file: string; preload: string; icon: string; parent: BrowserWindow | null; words: PickerWords }

/** What the picker window is told: its words and the sources to show. Sent only to that window. */
interface PickerData { words: PickerWords; sources: Source[] }

/**
 * The window where the person picks a screen or window to share (X11 only; Wayland has the system's dialog). Like the server screen it
 * is a file of the app's own with no script: its preload builds the list and sends back the id clicked. Resolves with that id, or null
 * when the window is closed or cancelled. The reply is heard only from that window (`screen.ts` accepts only an id that was offered).
 */
export function createPicker(): (deps: PickerDeps, sources: Source[]) => Promise<string | null> {
  let current: { url: string; data: PickerData; done(id: string | null): void } | null = null;
  const fromPicker = (event: IpcMainEvent | IpcMainInvokeEvent): boolean => current !== null && event.senderFrame?.url === current.url;
  ipcMain.handle('picker:data', (event) => (fromPicker(event) ? current?.data ?? null : null));
  ipcMain.on('picker:pick', (event, id: unknown) => {
    if (!fromPicker(event) || current === null) return;
    current.done(typeof id === 'string' ? id : null);
  });

  return (deps, sources) => new Promise<string | null>((resolve) => {
    const win = new BrowserWindow({
      width: 760, height: 560, minWidth: 420, minHeight: 360, title: deps.words.title, icon: deps.icon,
      ...(deps.parent === null ? {} : { parent: deps.parent, modal: true }),
      webPreferences: { preload: deps.preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    win.removeMenu();
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    let finished = false;
    const done = (id: string | null): void => {
      if (finished) return;
      finished = true;
      current = null;
      resolve(id);
      if (!win.isDestroyed()) win.close();
    };
    current = { url: pathToFileURL(deps.file).href, data: { words: deps.words, sources }, done };
    win.on('closed', () => done(null));
    void win.loadFile(deps.file);
  });
}
