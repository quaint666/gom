import { contextBridge, ipcRenderer } from 'electron';

// The page's side of the bridge (`Scripts/desktop.ts` in the server's project). It is given to every page this window shows, so the
// shell answers a message only from the server's own page, and speaks only to it.
const CHANNEL = 'gom:desktop';
const listeners: Array<(message: string) => void> = [];

ipcRenderer.on(CHANNEL, (_event, message: unknown) => {
  if (typeof message === 'string') for (const listen of listeners) listen(message);
});

contextBridge.exposeInMainWorld('gomDesktop', {
  postMessage: (message: unknown): void => { if (typeof message === 'string') ipcRenderer.send(CHANNEL, message); },
  listen: (callback: unknown): void => { if (typeof callback === 'function') listeners.push(callback as (message: string) => void); },
});
