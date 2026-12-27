import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { lockPermissions } from '../src/permissions.js';
import { createPicker } from '../src/picker.js';

// The picker's window and the session's permissions against a stand-in Electron: who is answered, and with what.
const world = vi.hoisted(() => ({ windows: [] as any[], ipc: null as any, handlers: new Map<string, (event: object) => unknown>() }));
vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  world.ipc = Object.assign(new Emitter(), { handle: (name: string, f: (event: object) => unknown) => { world.handlers.set(name, f); } });
  class BrowserWindow extends Emitter {
    closed = false; webContents = Object.assign(new Emitter(), { setWindowOpenHandler: () => undefined });
    constructor(public options: object) { super(); world.windows.push(this); }
    removeMenu() {} loadFile() { return Promise.resolve(); } isDestroyed() { return this.closed; }
    close() { this.closed = true; this.emit('closed'); }
  }
  return { BrowserWindow, ipcMain: world.ipc };
});
beforeEach(() => { world.windows = []; (world.ipc as EventEmitter).removeAllListeners(); });

const PICKER = 'file:///opt/gom/picker.html';
const words = { title: 'Share', screens: 'Screens', windows: 'Windows', cancel: 'Cancel' };
const sources = [{ id: 'screen:1', name: 'Screen', kind: 'screen' as const, thumbnail: '' }];
const open = () => {
  const pick = createPicker();
  return { answer: pick({ file: '/opt/gom/picker.html', preload: 'p', icon: 'i', parent: null, words }, sources), window: world.windows.at(-1) };
};
const press = (url: string, id: unknown): void => { world.ipc.emit('picker:pick', { senderFrame: { url } }, id); };

describe('the picker of what to share', () => {
  it('PLT-22: gives the id that was pressed in its own window, and closes', async () => {
    const { answer, window } = open();
    expect(world.handlers.get('picker:data')!({ senderFrame: { url: PICKER } })).toEqual({ words, sources });
    press(PICKER, 'screen:1');
    expect(await answer).toBe('screen:1');
    expect(window.closed).toBe(true);
    // Done: nobody is told the sources any more.
    expect(world.handlers.get('picker:data')!({ senderFrame: { url: PICKER } })).toBeNull();
  });

  it('PLT-22: hears no other page, and tells it nothing of the screens', async () => {
    const { answer, window } = open();
    for (const url of ['https://gom.example/', 'file:///tmp/picker.html', `${PICKER}#x`]) {
      expect(world.handlers.get('picker:data')!({ senderFrame: { url } })).toBeNull();
      press(url, 'screen:1');
    }
    expect(window.closed).toBe(false);
    window.close();
    expect(await answer).toBeNull();
  });

  it('PLT-22: closed, cancelled or given something that is no id, nothing is shared', async () => {
    for (const end of [(w: any) => w.close(), () => press(PICKER, null), () => press(PICKER, { id: 'screen:1' })]) {
      const { answer, window } = open();
      end(window);
      expect(await answer).toBeNull();
    }
  });
});

describe('what a page may ask the computer for', () => {
  it('PLT-11: is judged by the server in use now, for the asking page’s own address, both when it asks and when it looks', () => {
    let [request, check]: any[] = [];
    let server: string | null = 'https://gom.example';
    const share = vi.fn();
    let display: any;
    lockPermissions({ setPermissionRequestHandler: (f: any) => { request = f; }, setPermissionCheckHandler: (f: any) => { check = f; }, setDisplayMediaRequestHandler: (f: any) => { display = f; } } as never, () => server, share);
    const asks = (permission: string, requestingUrl?: string): boolean => { let out: boolean | undefined; request(null, permission, (yes: boolean) => { out = yes; }, { requestingUrl }); return out!; };
    expect([asks('media', 'https://gom.example/c/1'), check(null, 'media', 'https://gom.example')]).toEqual([true, true]);
    for (const url of ['https://other.example/', 'https://gom.example.evil.example/', undefined]) expect([asks('media', url), check(null, 'media', url ?? '')]).toEqual([false, false]);
    expect([asks('geolocation', 'https://gom.example/'), check(null, 'geolocation', 'https://gom.example')]).toEqual([false, false]);
    server = 'https://new.example';
    expect([asks('media', 'https://gom.example/'), asks('media', 'https://new.example/')]).toEqual([false, true]);
    server = null;
    expect(asks('media', 'https://new.example/')).toBe(false);
    display('what', 'answer');
    expect(share).toHaveBeenCalledWith('what', 'answer');
  });
});
