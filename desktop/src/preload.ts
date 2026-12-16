import { contextBridge, ipcRenderer } from 'electron';

// The page's side of the bridge (`Scripts/desktop.ts` in the server's project). It is given to every page this window shows, so the
// shell answers a message only from the server's own page, and speaks only to it.
const CHANNEL = 'gom:desktop';
const listeners: Array<(message: string) => void> = [];

ipcRenderer.on(CHANNEL, (_event, message: unknown) => {
  if (typeof message === 'string') for (const listen of listeners) listen(message);
});

// The app's own "cannot connect" page asks for its two buttons through this. The shell answers only from that page's address
// (`offline.ts`), so a server page that finds it here can do nothing with it.
contextBridge.exposeInMainWorld('gomOffline', {
  act: (what: unknown): void => { if (what === 'retry' || what === 'server') ipcRenderer.send('gom:offline', what); },
});

contextBridge.exposeInMainWorld('gomDesktop', {
  postMessage: (message: unknown): void => { if (typeof message === 'string') ipcRenderer.send(CHANNEL, message); },
  listen: (callback: unknown): void => { if (typeof callback === 'function') listeners.push(callback as (message: string) => void); },
});
