import { describe, expect, it, vi } from 'vitest';
import { handleFromPage, type Bridge } from '../src/bridge.js';
import type { Settings } from '../src/protocol.js';

function fakeBridge(initial: Settings = { notifications: true, level: 'words', closeToTray: true, startAtLogin: false }) {
  let settings = { ...initial };
  const bridge: Bridge = {
    version: '3.4.0',
    settings: () => ({ ...settings }),
    change: vi.fn((patch: Partial<Settings>) => { settings = { ...settings, ...patch }; return { ...settings }; }),
    show: vi.fn(), clear: vi.fn(), unread: vi.fn(), send: vi.fn(), hello: vi.fn(), soundOff: vi.fn(), call: vi.fn(),
  };
  return bridge;
}
const say = (bridge: Bridge, m: unknown) => handleFromPage(bridge, typeof m === 'string' ? m : JSON.stringify(m));

describe('what the page says', () => {
  it('PLT-12: is answered with the app\'s version and choices when it says hello', () => {
    const b = fakeBridge();
    say(b, { t: 'hello', v: 1 });
    expect(b.hello).toHaveBeenCalledWith(1);
    expect(JSON.parse((b.send as ReturnType<typeof vi.fn>).mock.calls[0]![0] as string)).toEqual({ t: 'hello', v: 2, app: '3.4.0', notifications: true, level: 'words', closeToTray: true, startAtLogin: false });
  });

  it('PLT-12: shows a notification, made safe, while they are on', () => {
    const b = fakeBridge();
    say(b, { t: 'notify', c: 'c-1', title: 'Minh', body: 'xem <a href="http://evil.example/">link</a> & <b>đậm</b>' });
    expect(b.show).toHaveBeenCalledWith('c-1', { title: 'Minh', body: 'xem &lt;a href="http://evil.example/"&gt;link&lt;/a&gt; &amp; &lt;b&gt;đậm&lt;/b&gt;' });
  });

  it('PLT-12: shows nothing once they are off, whatever the page says', () => {
    const b = fakeBridge({ notifications: false, level: 'words', closeToTray: true, startAtLogin: false });
    say(b, { t: 'notify', c: 'c-1', title: 'Minh', body: 'x' });
    expect(b.show).not.toHaveBeenCalled();
  });

  it('CAL-12: takes the sound away when the page says its share ended', () => {
    const b = fakeBridge();
    say(b, { t: 'soundoff' });
    expect(b.soundOff).toHaveBeenCalledOnce();
  });

  it('NOT-9: counts the badge and closes a conversation\'s notification', () => {
    const b = fakeBridge();
    say(b, { t: 'unread', n: 4 });
    say(b, { t: 'clear', c: 'c-1' });
    expect(b.unread).toHaveBeenCalledWith(4);
    expect(b.clear).toHaveBeenCalledWith('c-1');
  });

  it('PLT-12: keeps a changed choice and says the choices as they are now', () => {
    const b = fakeBridge();
    say(b, { t: 'set', level: 'nothing', closeToTray: false });
    expect(b.change).toHaveBeenCalledWith({ level: 'nothing', closeToTray: false });
    expect(JSON.parse((b.send as ReturnType<typeof vi.fn>).mock.calls[0]![0] as string)).toEqual({ t: 'settings', notifications: true, level: 'nothing', closeToTray: false, startAtLogin: false });
  });

  it('PLT-22: hands on how a call stands, as the page told it, and not a call that is malformed', () => {
    const b = fakeBridge();
    say(b, { t: 'call', s: 'incoming', name: 'Mẹ', video: true, muted: false });
    expect(b.call).toHaveBeenCalledWith({ s: 'incoming', name: 'Mẹ', video: true, muted: false });
    say(b, { t: 'call', s: 'ringing', name: 'Mẹ', video: true, muted: false });
    say(b, { t: 'call', s: 'active' });
    expect(b.call).toHaveBeenCalledTimes(1);
  });

  // no requirement: a malformed message from the page
  it('is ignored when it is not a message the app takes, and does nothing', () => {
    const b = fakeBridge();
    for (const m of ['', 'not json', '[]', '{"t":"set"}', '{"t":"notify","c":"c"}', '{"t":"unread","n":-3}', { t: 'who' }]) say(b, m);
    for (const fn of [b.change, b.show, b.clear, b.unread, b.send, b.call]) expect(fn).not.toHaveBeenCalled();
  });
});
