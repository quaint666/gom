import { describe, expect, it, vi } from 'vitest';
import { DESKTOP_DEFAULTS, DESKTOP_PROTOCOL, createDesktop, desktopPort, type DesktopPort } from '../Scripts/desktop.js';

/** The app's end of the bridge: what the page sent, and a way to speak as the app. */
function fakeApp() {
  const sent: Array<Record<string, unknown>> = [];
  const port: DesktopPort = { postMessage: (m) => { sent.push(JSON.parse(m) as Record<string, unknown>); }, onmessage: null };
  const say = (m: unknown) => port.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) });
  return { port, sent, say };
}
const hello = { t: 'hello', v: 1, app: '3.4.0', notifications: false, level: 'name', closeToTray: false };

describe('desktop: finding the app', () => {
  // no requirement: how the page reads and writes what goes to the server or an app
  it('is there only when the app put a gomDesktop object with postMessage on the window', () => {
    expect(desktopPort({} as Window)).toBeUndefined();
    expect(desktopPort({ gomDesktop: {} } as unknown as Window)).toBeUndefined();
    expect(desktopPort({ gomDesktop: null } as unknown as Window)).toBeUndefined();
    const port = { postMessage: () => undefined, onmessage: null };
    expect(desktopPort({ gomDesktop: port } as unknown as Window)).toBe(port);
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('is not Android\'s gomApp', () => {
    expect(desktopPort({ gomApp: { postMessage: () => undefined } } as unknown as Window)).toBeUndefined();
  });
});

describe('desktop: the conversation with the app', () => {
  // no requirement: how the page reads and writes what goes to the server or an app
  it('says hello at once, with its protocol version', () => {
    const app = fakeApp();
    createDesktop(app.port);
    expect(DESKTOP_PROTOCOL).toBe(2);
    expect(app.sent).toEqual([{ t: 'hello', v: 2 }]);
  });

  it('PLT-19: knows the sign-in choice only when the app says it, and keeps it separate from the others', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    app.say(hello);
    expect(desktop.settings().startAtLogin).toBeUndefined();
    app.say({ t: 'settings', notifications: true, level: 'words', closeToTray: true, startAtLogin: true });
    expect(desktop.settings()).toEqual({ notifications: true, level: 'words', closeToTray: true, startAtLogin: true });
    app.say({ t: 'settings', notifications: true, level: 'words', closeToTray: true, startAtLogin: 'yes' });
    expect(desktop.settings().startAtLogin).toBeUndefined();
  });

  it('PLT-12: assumes the defaults until the app answers, and then takes its choices and version', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    const changed = vi.fn();
    desktop.onSettings(changed);
    expect(desktop.settings()).toEqual({ notifications: true, level: 'words', closeToTray: true });
    expect(DESKTOP_DEFAULTS).toEqual({ notifications: true, level: 'words', closeToTray: true });
    expect(desktop.appVersion()).toBeNull();

    app.say(hello);

    expect(desktop.appVersion()).toBe('3.4.0');
    expect(desktop.settings()).toEqual({ notifications: false, level: 'name', closeToTray: false });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('PLT-12: follows a change the app makes itself (its tray menu)', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    const changed = vi.fn();
    desktop.onSettings(changed);
    app.say({ t: 'settings', notifications: true, level: 'nothing', closeToTray: true });
    expect(desktop.settings().level).toBe('nothing');
    expect(changed).toHaveBeenCalledTimes(1);
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('ignores what it cannot use: not JSON, no type, a choice missing or of the wrong kind, an unknown level', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    const changed = vi.fn();
    desktop.onSettings(changed);
    for (const m of ['not json', '{}', '[]', 'null', { t: 5 }, { t: 'settings', notifications: true }, { t: 'settings', notifications: 'yes', level: 'words', closeToTray: true },
      { t: 'settings', notifications: true, level: 'everything', closeToTray: true }, { t: 'hello', v: 1, app: '1', notifications: true, level: 'words' }, { t: 'who' }]) app.say(m);
    expect(desktop.settings()).toEqual(DESKTOP_DEFAULTS);
    expect(changed).not.toHaveBeenCalled();
  });

  it('PLT-12: answers a changed choice at once and tells the app only what changed', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    const changed = vi.fn();
    desktop.onSettings(changed);
    desktop.change({ closeToTray: false });
    expect(desktop.settings().closeToTray).toBe(false);
    expect(app.sent.at(-1)).toEqual({ t: 'set', closeToTray: false });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('NOT-9: hands a clicked notification\'s conversation to whoever asked, and nothing else', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    const opened = vi.fn();
    desktop.onOpen(opened);
    app.say({ t: 'open', c: '' });
    app.say({ t: 'open', c: 42 });
    app.say({ t: 'open' });
    expect(opened).not.toHaveBeenCalled();
    app.say({ t: 'open', c: 'c-1' });
    expect(opened).toHaveBeenCalledWith('c-1');
  });
});

describe('desktop: an app that has the page listen through a function (Electron)', () => {
  /** An app that cannot give the page an assignable `onmessage`, so it takes a listener instead. */
  function fakeListeningApp() {
    const sent: Array<Record<string, unknown>> = [];
    let listener: ((message: string) => void) | null = null;
    const port: DesktopPort = { postMessage: (m) => { sent.push(JSON.parse(m) as Record<string, unknown>); }, listen: (callback) => { listener = callback; } };
    return { port, sent, say: (m: unknown) => listener?.(typeof m === 'string' ? m : JSON.stringify(m)) };
  }

  // no requirement: how the page reads and writes what goes to the server or an app
  it('hears the app, as through onmessage', () => {
    const app = fakeListeningApp();
    const desktop = createDesktop(app.port);
    const opened = vi.fn();
    desktop.onOpen(opened);
    app.say(hello);
    app.say({ t: 'open', c: 'c-1' });
    expect(desktop.appVersion()).toBe('3.4.0');
    expect(desktop.settings()).toEqual({ notifications: false, level: 'name', closeToTray: false });
    expect(opened).toHaveBeenCalledWith('c-1');
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('still says hello first, and ignores what it cannot use', () => {
    const app = fakeListeningApp();
    const desktop = createDesktop(app.port);
    app.say('not json');
    app.say({ t: 'settings', notifications: 'yes' });
    expect(app.sent).toEqual([{ t: 'hello', v: 2 }]);
    expect(desktop.settings()).toEqual(DESKTOP_DEFAULTS);
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('is found as the app\'s object like the other form', () => {
    const port = { postMessage: () => undefined, listen: () => undefined };
    expect(desktopPort({ gomDesktop: port } as unknown as Window)).toBe(port);
  });
});

describe('desktop: what the page asks of the app', () => {
  it('PLT-12: asks for a notification while they are on, and not once they are off', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    desktop.notify({ c: 'c-1', title: 'Minh', body: 'ăn cơm chưa?' });
    expect(app.sent.at(-1)).toEqual({ t: 'notify', c: 'c-1', title: 'Minh', body: 'ăn cơm chưa?' });

    desktop.change({ notifications: false });
    const before = app.sent.length;
    desktop.notify({ c: 'c-1', title: 'Minh', body: 'nữa' });
    expect(app.sent).toHaveLength(before);
  });

  it('PLT-12: sends the badge count only when it changes', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    desktop.unread(0);
    desktop.unread(0);
    desktop.unread(3);
    desktop.unread(3);
    desktop.unread(0);
    expect(app.sent.filter((m) => m['t'] === 'unread')).toEqual([{ t: 'unread', n: 0 }, { t: 'unread', n: 3 }, { t: 'unread', n: 0 }]);
  });

  it('NOT-9: closes a conversation\'s notifications when it is looked at, from the page or through the push interface', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    desktop.clear('c-1');
    desktop.pusher.clear('c-2');
    expect(app.sent.slice(1)).toEqual([{ t: 'clear', c: 'c-1' }, { t: 'clear', c: 'c-2' }]);
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('keeps going when the app is gone', () => {
    const app = fakeApp();
    app.port.postMessage = () => { throw new Error('closed'); };
    expect(() => { const d = createDesktop(app.port); d.notify({ c: 'c', title: 't', body: 'b' }); d.unread(1); d.clear('c'); d.change({ level: 'name' }); }).not.toThrow();
  });
});

describe('desktop: the push interface it stands in for', () => {
  // no requirement: how the page reads and writes what goes to the server or an app
  it('offers nothing to subscribe to, so the page\'s own notification offer finds no push service to ask', async () => {
    const desktop = createDesktop(fakeApp().port);
    expect(desktop.pusher.support()).toBe('unsupported');
    expect(await desktop.pusher.subscribe('key')).toBe('failed');
    expect(await desktop.pusher.current()).toBeNull();
    await expect(desktop.pusher.unsubscribe()).resolves.toBeUndefined();
  });

  it('PLT-12: reports the permission as the person\'s choice', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    expect(desktop.pusher.permission()).toBe('granted');
    desktop.change({ notifications: false });
    expect(desktop.pusher.permission()).toBe('denied');
  });
});

describe('desktop: a call', () => {
  const ringing = { s: 'incoming' as const, name: 'Mẹ', video: false, muted: false };

  it('PLT-22: tells the app how the call stands, with only what the app shows', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    desktop.call(ringing);
    desktop.call({ s: 'active', name: 'Mẹ', video: true, muted: true });
    expect(app.sent.slice(1)).toEqual([
      { t: 'call', s: 'incoming', name: 'Mẹ', video: false, muted: false },
      { t: 'call', s: 'active', name: 'Mẹ', video: true, muted: true },
    ]);
  });

  it('PLT-22: does not tell the app the same thing twice, and tells it again when something changed', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    desktop.call(ringing);
    desktop.call({ ...ringing });
    expect(app.sent.filter((m) => m['t'] === 'call')).toHaveLength(1);
    desktop.call({ ...ringing, muted: true });
    desktop.call({ s: 'none', name: '', video: false, muted: false });
    expect(app.sent.filter((m) => m['t'] === 'call')).toHaveLength(3);
  });

  it('PLT-22: cuts a very long name before it goes to the app', () => {
    const app = fakeApp();
    createDesktop(app.port).call({ ...ringing, name: 'x'.repeat(500) });
    expect((app.sent.at(-1)!['name'] as string).length).toBe(100);
  });

  it('PLT-22: hears what the person chose in the app (the alert\'s buttons, the tray\'s items), and nothing it does not know', () => {
    const app = fakeApp();
    const desktop = createDesktop(app.port);
    const got = vi.fn();
    desktop.onCallAction(got);
    for (const action of ['answer', 'decline', 'mute', 'hangup']) app.say({ t: 'call', do: action });
    expect(got.mock.calls.map((c) => c[0])).toEqual(['answer', 'decline', 'mute', 'hangup']);
    app.say({ t: 'call', do: 'format-disk' });
    app.say({ t: 'call' });
    app.say({ t: 'call', do: 7 });
    app.say({ t: 'something-else', do: 'answer' });
    expect(got).toHaveBeenCalledTimes(4);
  });
});
