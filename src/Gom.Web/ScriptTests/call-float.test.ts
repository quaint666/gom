import { describe, expect, it, vi } from 'vitest';
import { CHAT, ID, ringingOut, servers, setup } from './call-setup.js';
import { flush, ok } from './helpers.js';

type T = ReturnType<typeof setup>;
const api = () => ({ callServers: vi.fn(async () => ok({ ...servers, video: true })) });
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };
const desk = (over: Parameters<typeof setup>[0] = {}) => setup({ api: api(), floating: true, ...over });
const inPage = (t: T, which: string) => t.host.querySelector<HTMLButtonElement>(`[data-call="${which}"]`);
const inWindow = (t: T, which: string) => t.windows.at(-1)!.document.querySelector<HTMLButtonElement>(`[data-call="${which}"]`);
const click = async (b: HTMLButtonElement) => { b.click(); await settle(); };

async function answered(t: T) {
  await ringingOut(t);
  t.calls.frame({ kind: 'accepted', id: ID, c: CHAT, sdp: 'v=0 their answer' });
  await settle();
  t.peers[0]!.state('connected');
  await settle();
}

describe('a call in a floating window', () => {
  it('CAL-33: is offered only where the browser has such windows, at a computer', async () => {
    for (const [t, there] of [[desk(), true], [desk({ phone: true }), false], [setup({ api: api() }), false]] as const) {
      await answered(t);
      expect(inPage(t, 'float') !== null).toBe(there);
    }
  });

  it('CAL-33: moves there, leaving the bar in the page', async () => {
    const t = desk();
    await answered(t);
    await click(inPage(t, 'float')!);
    expect(t.windows).toHaveLength(1);
    expect(t.host.querySelector('.call-bar')).not.toBeNull();
    expect(t.host.querySelector('.call-screen')).toBeNull();
    expect(t.windows[0]!.document.body.textContent).toContain('Mẹ');

    t.calls.frame({ kind: 'camera', id: ID, c: CHAT, on: true });
    expect(t.windows[0]!.document.querySelector('.call-picture')).not.toBeNull();
  });

  it('CAL-33: mutes, films and hangs up from there', async () => {
    const t = desk();
    await answered(t);
    await click(inPage(t, 'float')!);
    await click(inWindow(t, 'mute')!);
    expect(t.track.enabled).toBe(false);
    await click(inWindow(t, 'camera')!);
    expect(t.cameras).toHaveLength(1);
    expect(t.windows[0]!.document.querySelector('.call-self video')).not.toBeNull();
    await click(inWindow(t, 'hang')!);
    expect(t.api.hangUp).toHaveBeenCalledWith(ID);
    expect(t.windows[0]!.closed).toBe(true);
  });

  it('CAL-33: brings the whole call back when the window is closed, or from the bar', async () => {
    const t = desk();
    await answered(t);
    await click(inPage(t, 'float')!);
    t.windows[0]!.leave();
    await settle();
    expect(t.host.querySelector('.call-screen')).not.toBeNull();

    await click(inPage(t, 'float')!);
    await click(inPage(t, 'open')!);
    expect(t.windows[1]!.closed).toBe(true);
    expect(t.host.querySelector('.call-screen')).not.toBeNull();
  });

  it('CAL-33: takes your camera\'s shape there too, once its picture arrives', async () => {
    const t = desk();
    await answered(t);
    await click(inPage(t, 'float')!);
    await click(inWindow(t, 'camera')!);
    const mine = t.windows[0]!.document.querySelector('.call-self video')!;
    Object.defineProperties(mine, { videoWidth: { value: 1280 }, videoHeight: { value: 720 } });
    mine.dispatchEvent(new Event('resize'));
    expect(t.windows[0]!.document.querySelector('.call-self')!.hasAttribute('data-wide')).toBe(true);
  });

  it('CAL-33: says there when the camera is refused or stops', async () => {
    const t = desk({ camera: async () => { throw new Error('refused'); } });
    await answered(t);
    await click(inPage(t, 'float')!);
    await click(inWindow(t, 'camera')!);
    expect(t.windows[0]!.document.body.textContent).toContain('Gom cần máy ảnh');

    const gone = desk();
    await answered(gone);
    await click(inPage(gone, 'float')!);
    await click(inWindow(gone, 'camera')!);
    gone.cameras[0]!.track.onended!();
    await settle();
    expect(gone.windows[0]!.document.body.textContent).toContain('Máy ảnh đã dừng');
  });

  it('CAL-33: closes when they hang up', async () => {
    const t = desk();
    await answered(t);
    await click(inPage(t, 'float')!);
    t.calls.frame({ kind: 'ended', id: ID, c: CHAT, outcome: 'completed' });
    expect(t.windows[0]!.closed).toBe(true);
    expect(t.host.querySelector('.call-screen')).not.toBeNull();   // the ending is said in the page
  });

  it('CAL-33: can be opened by the browser itself while a call goes on, and only then', async () => {
    const t = desk();
    expect(t.auto.open).toBeNull();
    await answered(t);
    t.auto.open!();
    await settle();
    expect(t.windows).toHaveLength(1);
    t.calls.frame({ kind: 'ended', id: ID, c: CHAT, outcome: 'completed' });
    expect(t.auto.open).toBeNull();
  });
});

describe('a shared screen in a floating window', () => {
  it('CAL-33: takes their camera’s place there', async () => {
    const t = desk({ api: { callServers: vi.fn(async () => ok({ ...servers, video: true, screen: true })) } });
    await answered(t);
    await click(inPage(t, 'float')!);
    t.calls.frame({ kind: 'camera', id: ID, c: CHAT, on: true });
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: true });
    const picture = t.windows[0]!.document.querySelector<HTMLVideoElement>('.call-picture')!;
    expect(picture.classList).toContain('screen');
    expect((picture.srcObject as unknown as { of: MediaStreamTrack }).of).toBe(t.peers[0]!.video[1]!.receiver.track);
  });
});
