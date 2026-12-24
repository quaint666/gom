import { describe, expect, it } from 'vitest';
import { createShare, onWayland, type ShareAnswer, type Source } from '../src/screen.js';

const SERVER = 'https://gom.example.org';
const screen: Source = { id: 'screen:0:0', name: 'Entire screen', kind: 'screen', thumbnail: 'data:image/png;base64,AA==' };
const window1: Source = { id: 'window:9:0', name: 'Editor', kind: 'window', thumbnail: '' };

/** A share with stand-in sources and picker; `asked` says what the code asked for, and `answers` what the page got. */
function setup(options: { wayland?: boolean; sources?: () => Promise<Source[]>; choose?: (s: Source[]) => Promise<string | null>; sound?: () => Promise<void> } = {}) {
  const asked = { sources: 0, choose: 0, sound: 0 };
  const share = createShare({
    server: () => SERVER, wayland: options.wayland ?? false,
    sources: () => { asked.sources++; return (options.sources ?? (() => Promise.resolve([screen, window1])))(); },
    choose: (sources) => { asked.choose++; return (options.choose ?? (() => Promise.resolve(screen.id)))(sources); },
    sound: () => { asked.sound++; return (options.sound ?? (() => Promise.resolve()))(); },
  });
  const request = (over: Partial<{ securityOrigin: string; videoRequested: boolean }> = {}): Promise<Parameters<ShareAnswer>[0]> =>
    new Promise((resolve) => share({ securityOrigin: SERVER, videoRequested: true, ...over }, resolve));
  return { asked, request };
}

describe('onWayland', () => {
  it('PLT-22: is true only when the session says Wayland and a Wayland display is set', () => {
    expect(onWayland({ XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' })).toBe(true);
    expect(onWayland({ XDG_SESSION_TYPE: 'x11', WAYLAND_DISPLAY: 'wayland-0' })).toBe(false);
    expect(onWayland({ XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: '' })).toBe(false);
    expect(onWayland({ XDG_SESSION_TYPE: 'wayland' })).toBe(false);
    expect(onWayland({})).toBe(false);
  });
});

describe('sharing the screen on X11', () => {
  it('PLT-22: shows the picker with what can be shared, and shares the one that is clicked', async () => {
    let shown: Source[] = [];
    const { request, asked } = setup({ choose: (sources) => { shown = sources; return Promise.resolve(window1.id); } });
    expect(await request()).toEqual({ video: { id: 'window:9:0', name: 'Editor' } });
    expect(shown).toEqual([screen, window1]);
    expect(asked.choose).toBe(1);
  });

  it('PLT-22: shares nothing when the picker is cancelled or closed', async () => {
    expect(await setup({ choose: () => Promise.resolve(null) }).request()).toBeNull();
  });

  it('PLT-22: shares nothing for an id the picker was never offered', async () => {
    expect(await setup({ choose: () => Promise.resolve('screen:99:0') }).request()).toBeNull();
  });

  it('PLT-22: shares nothing, and shows no picker, when there is nothing to share', async () => {
    const { request, asked } = setup({ sources: () => Promise.resolve([]) });
    expect(await request()).toBeNull();
    expect(asked.choose).toBe(0);
  });

  it('PLT-22: can be asked again after a failure', async () => {
    let fail = true;
    const { request } = setup({ sources: () => (fail ? Promise.reject(new Error('no capture')) : Promise.resolve([screen])) });
    expect(await request()).toBeNull();
    fail = false;
    expect(await request()).toEqual({ video: { id: screen.id, name: screen.name } });
  });

  it('PLT-22: shares nothing when listing the sources fails, or the picker does', async () => {
    expect(await setup({ sources: () => Promise.reject(new Error('no capture')) }).request()).toBeNull();
    expect(await setup({ choose: () => Promise.reject(new Error('window failed')) }).request()).toBeNull();
  });
});

describe('sharing the screen on Wayland', () => {
  it('PLT-22: uses the one source the system dialog returned, and shows no picker of ours', async () => {
    const { request, asked } = setup({ wayland: true, sources: () => Promise.resolve([window1]) });
    expect(await request()).toEqual({ video: { id: 'window:9:0', name: 'Editor' } });
    expect(asked.choose).toBe(0);
  });

  it('PLT-22: shares nothing when the system dialog is cancelled (the capture fails) or returns nothing', async () => {
    expect(await setup({ wayland: true, sources: () => Promise.reject(new Error('cancelled')) }).request()).toBeNull();
    expect(await setup({ wayland: true, sources: () => Promise.resolve([]) }).request()).toBeNull();
  });
});

describe('who may ask', () => {
  it('PLT-11: answers only the server\'s own page, and looks at nothing for any other', async () => {
    for (const securityOrigin of ['https://evil.example.org', 'http://gom.example.org', 'https://gom.example.org.evil.example.org', '', 'null']) {
      const { request, asked } = setup();
      expect(await request({ securityOrigin }), securityOrigin).toBeNull();
      expect(asked.sources, securityOrigin).toBe(0);
    }
  });

  it('PLT-11: answers nothing before a server is known', async () => {
    const share = createShare({ server: () => null, wayland: false, sources: () => Promise.resolve([screen]), choose: () => Promise.resolve(screen.id), sound: () => Promise.resolve() });
    expect(await new Promise((resolve) => share({ securityOrigin: SERVER, videoRequested: true }, resolve))).toBeNull();
  });

  it('CAL-12: offers sound once a source is picked, before the answer, on X11 and on Wayland', async () => {
    for (const wayland of [false, true]) {
      const order: string[] = [];
      let offered: () => void = () => undefined;
      const t = setup({ wayland, sound: () => new Promise<void>((resolve) => { order.push('sound'); offered = () => { order.push('offered'); resolve(); }; }) });
      const done = t.request().then(() => order.push('answered'));
      await new Promise((r) => setTimeout(r, 0));   // the answer would be here by now if it did not wait
      offered();
      await done;
      expect(order, wayland ? 'wayland' : 'x11').toEqual(['sound', 'offered', 'answered']);
    }
  });

  it('CAL-12: does not offer sound when nothing was picked', async () => {
    const cancelled = setup({ choose: () => Promise.resolve(null) });
    expect(await cancelled.request()).toBeNull();
    expect(cancelled.asked.sound).toBe(0);
  });

  it('CAL-12: still shares the screen when the sound step fails', async () => {
    const broken = setup({ sound: () => Promise.reject(new Error('no pipewire')) });
    expect(await broken.request()).toEqual({ video: { id: screen.id, name: screen.name } });
  });

  it('PLT-22: shares only video: a request for sound alone is refused', async () => {
    const { request, asked } = setup();
    expect(await request({ videoRequested: false })).toBeNull();
    expect(asked.sources).toBe(0);
  });

  it('PLT-22: takes one request at a time: a second while the picker is open is refused, and the next one after is served', async () => {
    let click: (id: string | null) => void = () => undefined;
    const { request, asked } = setup({ choose: () => new Promise((resolve) => { click = resolve; }) });
    const first = request();
    await new Promise((r) => setTimeout(r, 0));
    expect(await request()).toBeNull();
    expect(asked.sources).toBe(1);
    click(screen.id);
    expect(await first).toEqual({ video: { id: screen.id, name: screen.name } });
    const third = request();
    await new Promise((r) => setTimeout(r, 0));
    click(null);
    expect(await third).toBeNull();
    expect(asked.sources).toBe(2);
  });
});
