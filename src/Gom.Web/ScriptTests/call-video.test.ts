import { describe, expect, it, vi } from 'vitest';
import { CHAT, ID, info, ringingOut, servers, setup } from './call-setup.js';
import { fail, flush, ok } from './helpers.js';

const VIDEO_OFFER = 'v=0 their offer with video';

type T = ReturnType<typeof setup>;
const api = (video = true) => ({ callServers: vi.fn(async () => ok({ ...servers, video })) });
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };
const button = (t: T, which: string) => t.host.querySelector<HTMLButtonElement>(`[data-call="${which}"]`);
const press = async (t: T, which: string) => { button(t, which)!.click(); await settle(); };
const sent = (t: T) => t.peers[0]!.video[0]!.sent;

/** Calls (with the camera already on when asked) and has them answer. */
async function answered(t: T, video = false) {
  const started = t.calls.start(CHAT, { name: 'Mẹ' }, video);
  await settle();
  t.peers[0]!.gatherNow();
  await started;
  t.calls.frame({ kind: 'accepted', id: ID, c: CHAT, sdp: 'v=0 their answer' });
  await settle();
  t.peers[0]!.state('connected');
  await settle();
}

/** Their call rings here. */
function ringingIn(t: T, video: boolean) {
  t.calls.frame({ kind: 'incoming', id: ID, c: CHAT, from: { id: 'u-mom', displayName: 'Mẹ' }, video });
}

async function pickUp(t: T) {
  button(t, 'answer')!.click();
  await settle();
  t.peers[0]!.gatherNow();
  await settle();
}

const answering = () => setup({ api: { ...api(), getCall: vi.fn(async () => ok(info({ offer: VIDEO_OFFER, video: true }))) } });

describe('video calls: the slot', () => {
  it('CAL-11: makes a video slot with the offer only when the other side takes video', async () => {
    const t = setup({ api: api() });
    await ringingOut(t);
    expect(t.peers[0]!.video.map((v) => v.direction)).toEqual(['sendrecv']);
    expect(t.cameras).toHaveLength(0);

    const old = setup({ api: api(false) });
    await ringingOut(old);
    expect(old.peers[0]!.video).toHaveLength(0);
    expect(button(old, 'camera')!.getAttribute('aria-disabled')).toBe('true');
    await press(old, 'camera');
    expect(old.text()).toContain('không bật được video');
    expect(old.cameras).toHaveLength(0);
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('answers a video offer ready to send as well as receive', async () => {
    const t = answering();
    ringingIn(t, false);
    await pickUp(t);
    expect(t.peers[0]!.video[0]!.direction).toBe('sendrecv');
    expect(t.cameras).toHaveLength(0);
  });
});

describe('video calls: your camera', () => {
  it('CAL-11: turns on and off by the top button, and tells the other side', async () => {
    const t = setup({ api: api() });
    await answered(t);
    expect(button(t, 'camera')!.getAttribute('aria-pressed')).toBe('false');

    await press(t, 'camera');
    expect(t.cameras.map((c) => c.facing)).toEqual(['user']);
    expect(sent(t)).toEqual([t.cameras[0]!.track]);
    expect(t.api.callCamera).toHaveBeenLastCalledWith(ID, true);
    expect(button(t, 'camera')!.getAttribute('aria-pressed')).toBe('true');
    expect(t.host.querySelector('.call-self video')).not.toBeNull();
    expect(t.peers[0]!.video[0]!.parameters.encodings[0]!.maxBitrate).toBe(1_500_000);

    await press(t, 'camera');
    expect(sent(t).at(-1)).toBeNull();
    expect(t.cameras[0]!.track.stopped).toBe(true);
    expect(t.api.callCamera).toHaveBeenLastCalledWith(ID, false);
    expect(t.host.querySelector('.call-self')).toBeNull();
  });

  it('CAL-11: is on from the start of a video call, and the server hears once they answer', async () => {
    const t = setup({ api: api() });
    const started = t.calls.start(CHAT, { name: 'Mẹ' }, true);
    await settle();
    t.peers[0]!.gatherNow();
    await started;
    expect(t.api.startCall).toHaveBeenCalledWith(CHAT, 'client-1', 'v=0 offer+addresses', true);
    expect(t.cameras).toHaveLength(1);
    expect(t.api.callCamera).not.toHaveBeenCalled();
    t.calls.frame({ kind: 'accepted', id: ID, c: CHAT, sdp: 'v=0 their answer' });
    await settle();
    expect(t.api.callCamera).toHaveBeenCalledWith(ID, true);
  });

  it('CAL-11: comes on when a video call is answered, unless turned off while it rang', async () => {
    const t = answering();
    ringingIn(t, true);
    expect(t.text()).toContain('Cuộc gọi video đến');
    expect(button(t, 'answer')!.innerHTML).toContain('M15 10.5l6-3.5');   // the video camera, not the phone
    expect(t.cameras).toHaveLength(0);   // nothing is filmed before the answer
    await pickUp(t);
    expect(t.cameras).toHaveLength(1);
    expect(t.api.callCamera).toHaveBeenCalledWith(ID, true);

    const off = answering();
    ringingIn(off, true);
    await press(off, 'camera');
    await pickUp(off);
    expect(off.cameras).toHaveLength(0);
  });

  it('CAL-11: stays off, and the call goes on, when the camera is refused', async () => {
    const t = setup({ api: api(), camera: async () => { throw new Error('refused'); } });
    await answered(t);
    await press(t, 'camera');
    expect(t.text()).toContain('Gom cần máy ảnh');
    expect(button(t, 'camera')!.getAttribute('aria-pressed')).toBe('false');
    expect(t.api.callCamera).not.toHaveBeenCalled();
    expect(t.calls.busy()).toBe(true);
  });

  it('CAL-11: switches between the front and back camera on a phone only', async () => {
    const t = setup({ api: api(), phone: true });
    await answered(t, true);
    await press(t, 'flip');
    expect(t.cameras.map((c) => c.facing)).toEqual(['user', 'environment']);
    expect(t.cameras[0]!.track.stopped).toBe(true);
    expect(sent(t).at(-1)).toBe(t.cameras[1]!.track);

    const desk = setup({ api: api() });
    await answered(desk, true);
    expect(button(desk, 'flip')).toBeNull();
  });

  it('CAL-11: pauses on a phone while the call is minimised or the page is hidden, and comes back', async () => {
    const t = setup({ api: api(), phone: true });
    await answered(t, true);
    await press(t, 'minimise');
    expect(t.cameras[0]!.track.stopped).toBe(true);
    expect(t.api.callCamera).toHaveBeenLastCalledWith(ID, false);
    await press(t, 'open');
    expect(t.cameras).toHaveLength(2);
    expect(t.api.callCamera).toHaveBeenLastCalledWith(ID, true);

    t.calls.hidden(true);
    await settle();
    expect(t.cameras[1]!.track.stopped).toBe(true);
    t.calls.hidden(false);
    await settle();
    expect(t.cameras).toHaveLength(3);
  });

  it('CAL-11: stays on at a computer, and the bar says the camera is on', async () => {
    const t = setup({ api: api() });
    await answered(t, true);
    t.calls.hidden(true);
    await press(t, 'minimise');
    expect(t.cameras).toHaveLength(1);
    expect(t.cameras[0]!.track.stopped).toBe(false);
    expect(t.api.callCamera).toHaveBeenCalledTimes(1);
    expect(t.host.querySelector('.call-bar [aria-label="Máy ảnh đang bật"]')).not.toBeNull();
    await press(t, 'open');
    await press(t, 'camera');
    await press(t, 'minimise');
    expect(t.host.querySelector('.call-bar [aria-label="Máy ảnh đang bật"]')).toBeNull();
  });

  it('CAL-11: is let go when the call ends', async () => {
    const t = setup({ api: api() });
    await answered(t, true);
    await press(t, 'hang');
    expect(t.cameras[0]!.track.stopped).toBe(true);
  });
});

describe('video calls: their camera', () => {
  it('CAL-11: fills the screen while it is on', async () => {
    const t = setup({ api: api() });
    await answered(t);
    expect(t.host.querySelector('.call-picture')).toBeNull();
    t.calls.frame({ kind: 'camera', id: ID, c: CHAT, on: true });
    expect(t.host.querySelector('.call-picture')).not.toBeNull();
    expect(t.host.querySelector('.call-box')!.classList).toContain('with-picture');
    t.calls.frame({ kind: 'camera', id: ID, c: CHAT, on: false });
    expect(t.host.querySelector('.call-picture')).toBeNull();
  });

  // no requirement: a helper whose result other tests check
  it('does not silence the call when their picture arrives with no stream', async () => {
    const t = setup({ api: api() });
    await answered(t);
    t.peers[0]!.ontrack?.({ streams: [] });
    expect(t.deps.play).not.toHaveBeenCalled();
  });

  // no requirement: a helper whose result other tests check
  it('leaves a refused call as it was', async () => {
    const t = setup({ api: { ...api(), startCall: vi.fn(async () => fail('invalid_sdp')) } });
    const started = t.calls.start(CHAT, { name: 'Mẹ' }, true);
    await settle();
    t.peers[0]!.gatherNow();
    await started;
    expect(t.cameras[0]!.track.stopped).toBe(true);
  });
});


/** Gives a video element the sizes jsdom does not: the picture's own, and the room it is drawn in. */
function sized(el: Element, picture: [number, number], room: [number, number] = [380, 640]) {
  Object.defineProperties(el, {
    videoWidth: { value: picture[0], configurable: true }, videoHeight: { value: picture[1], configurable: true },
    clientWidth: { value: room[0], configurable: true }, clientHeight: { value: room[1], configurable: true },
  });
  el.dispatchEvent(new Event('resize'));
}

describe('video calls: the shape of a picture', () => {
  it('CAL-11: shows the whole of their picture when it does not have the shape of the call', async () => {
    const t = setup({ api: api() });
    await answered(t);
    t.calls.frame({ kind: 'camera', id: ID, c: CHAT, on: true });
    const theirs = t.host.querySelector('.call-picture')!;

    sized(theirs, [1280, 720]);
    expect(theirs.hasAttribute('data-whole')).toBe(true);
    expect(t.host.querySelector('.call-box')!.hasAttribute('data-wide')).toBe(true);   // a computer's card takes its shape

    sized(theirs, [720, 1280]);
    expect(theirs.hasAttribute('data-whole')).toBe(false);
    expect(t.host.querySelector('.call-box')!.hasAttribute('data-wide')).toBe(false);
  });

  // no requirement: layout and look, from design/design-notes.md
  it('turns your own small picture with the camera', async () => {
    const t = setup({ api: api() });
    await answered(t, true);
    const mine = t.host.querySelector('.call-self video')!;
    sized(mine, [1280, 720], [104, 148]);
    expect(t.host.querySelector('.call-self')!.hasAttribute('data-wide')).toBe(true);
    sized(mine, [720, 1280], [104, 148]);
    expect(t.host.querySelector('.call-self')!.hasAttribute('data-wide')).toBe(false);
  });
});

describe('video calls: a camera that goes', () => {
  it('CAL-11: turns off and says so when the camera stops by itself', async () => {
    const t = setup({ api: api() });
    await answered(t, true);
    t.cameras[0]!.track.onended!();
    await settle();
    expect(t.api.callCamera).toHaveBeenLastCalledWith(ID, false);
    expect(button(t, 'camera')!.getAttribute('aria-pressed')).toBe('false');
    expect(sent(t).at(-1)).toBeNull();
    expect(t.text()).toContain('Máy ảnh đã dừng');
    expect(t.calls.busy()).toBe(true);

    await press(t, 'camera');
    expect(t.cameras).toHaveLength(2);
    expect(t.text()).not.toContain('Máy ảnh đã dừng');
  });

  it('CAL-11: offers no switch where there is one camera', async () => {
    const t = setup({ api: api(), phone: true, cameraCount: 1 });
    await answered(t, true);
    expect(button(t, 'flip')).toBeNull();
  });
});

describe('calls: after the socket comes back', () => {
  it('CAL-34: asks for the call again and takes their camera from it', async () => {
    const t = setup({ api: { ...api(), getCall: vi.fn(async () => ok(info({ state: 'active', peerCamera: true }))) } });
    await answered(t);
    expect(t.host.querySelector('.call-picture')).toBeNull();
    t.calls.resync();
    await settle();
    expect(t.host.querySelector('.call-picture')).not.toBeNull();
  });

  it('CAL-34: stops ringing here when another device answered meanwhile', async () => {
    const t = setup({ api: { ...api(), getCall: vi.fn(async () => ok(info({ state: 'active' }))) } });
    ringingIn(t, false);
    t.calls.resync();
    await settle();
    expect(t.calls.busy()).toBe(false);
  });

  it('CAL-34: ends a call that ended meanwhile', async () => {
    const t = setup({ api: { ...api(), getCall: vi.fn(async () => ok(info({ state: 'ended', outcome: 'completed' }))) } });
    await answered(t);
    t.calls.resync();
    await settle();
    expect(t.calls.busy()).toBe(false);
  });

  it('CAL-34: takes an answer it missed', async () => {
    const t = setup({ api: { ...api(), getCall: vi.fn(async () => ok(info({ state: 'active', answer: 'v=0 their answer' }))) } });
    await ringingOut(t);
    t.calls.resync();
    await settle();
    expect(t.peers[0]!.remote.at(-1)).toEqual({ type: 'answer', sdp: 'v=0 their answer' });
  });

  it('CAL-34: answers a mid-call offer it missed', async () => {
    const t = answering();
    ringingIn(t, false);
    await pickUp(t);
    t.api.getCall.mockResolvedValue(ok(info({ state: 'active', sdp: { type: 'offer', sdp: 'v=0 offer again', rev: 2 } })));
    t.calls.resync();
    await settle();
    t.peers[0]!.gatherNow();
    await settle();
    expect(t.api.callSdp).toHaveBeenCalledWith(ID, 'answer', 'v=0 answer+addresses');
  });
});

describe('calls: the keyboard', () => {
  it('UX-18: keeps Tab inside the call screen, round both ends', async () => {
    const t = setup({ api: api() });
    await answered(t);
    const all = [...t.host.querySelectorAll<HTMLButtonElement>('.call-screen button')];
    const tab = (shiftKey: boolean) => {
      const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(e);
      return e.defaultPrevented;
    };
    all.at(-1)!.focus();
    expect(tab(false)).toBe(true);
    expect(document.activeElement).toBe(all[0]);
    expect(tab(true)).toBe(true);
    expect(document.activeElement).toBe(all.at(-1));
    all[1]!.focus();
    expect(tab(false)).toBe(false);   // in the middle the browser moves it
  });
});

describe('video calls: the screen stays on', () => {
  it('CAL-13: while there is a picture, not in a voice call, and no longer once the call is over', async () => {
    const t = setup({ api: api() });
    await answered(t);
    expect(t.awake).toHaveBeenLastCalledWith(false);
    await press(t, 'camera');
    expect(t.awake).toHaveBeenLastCalledWith(true);
    await press(t, 'camera');
    expect(t.awake).toHaveBeenLastCalledWith(false);
    await press(t, 'camera');
    await press(t, 'hang');
    expect(t.awake).toHaveBeenLastCalledWith(false);
  });
});
