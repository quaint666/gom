import { describe, expect, it, vi } from 'vitest';
import { CHAT, ID, info, servers, setup } from './call-setup.js';
import { CONTROLS_MS } from '../Scripts/calls/call.js';
import { fail, flush, ok } from './helpers.js';

const SCREEN_OFFER = 'v=0 their offer with video and screen';

type T = ReturnType<typeof setup>;
type Over = NonNullable<Parameters<typeof setup>[0]>;
const api = (screen = true) => ({ callServers: vi.fn(async () => ok({ ...servers, video: true, screen })) });
const desk = (over: Over = {}) => setup({ ...over, api: { ...api(), ...over.api } });
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };
const button = (t: T, which: string) => t.host.querySelector<HTMLButtonElement>(`[data-call="${which}"]`);
const press = async (t: T, which: string) => { button(t, which)!.click(); await settle(); };
/** What has been put on the screen's slot (the second video one), in order. */
const sent = (t: T) => t.peers[0]!.video[1]!.sent;

/** Calls (with the camera on when asked) and has them answer. */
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

/** Their call, with room for a screen, is answered here. */
async function pickedUp(t: T) {
  t.calls.frame({ kind: 'incoming', id: ID, c: CHAT, from: { id: 'u-mom', displayName: 'Mẹ' }, video: false });
  button(t, 'answer')!.click();
  await settle();
  t.peers[0]!.gatherNow();
  await settle();
  t.peers[0]!.state('connected');
  await settle();
}

describe('screen sharing: the slot', () => {
  it('CAL-12: offers two video slots only when the other side shows a screen', async () => {
    const t = desk();
    await answered(t);
    expect(t.peers[0]!.video.map((v) => v.direction)).toEqual(['sendrecv', 'sendrecv']);
    expect(button(t, 'share')!.getAttribute('aria-disabled')).toBeNull();

    const old = setup({ api: api(false) });
    await answered(old);
    expect(old.peers[0]!.video).toHaveLength(1);
    expect(button(old, 'share')!.getAttribute('aria-disabled')).toBe('true');
    await press(old, 'share');
    expect(old.text()).toContain('Mẹ chưa xem được màn hình');
    expect(old.screens).toHaveLength(0);
  });

  it('CAL-12: sends on the second video slot when the person called', async () => {
    const t = desk({ api: { getCall: vi.fn(async () => ok(info({ offer: SCREEN_OFFER }))) } });
    await pickedUp(t);
    expect(t.peers[0]!.video.map((v) => v.direction)).toEqual(['sendrecv', 'sendrecv']);
    await press(t, 'share');
    expect(sent(t)).toEqual([t.screens[0]!.track]);
    expect(t.peers[0]!.video[0]!.sent).toEqual([]);
  });
});

describe('screen sharing: your screen', () => {
  it('CAL-12: has no share button on a phone, without a screen picker, or before the call is answered', async () => {
    const phone = desk({ phone: true });
    await answered(phone);
    expect(button(phone, 'share')).toBeNull();

    const none = desk({ display: false });
    await answered(none);
    expect(button(none, 'share')).toBeNull();

    const ringing = desk();
    const started = ringing.calls.start(CHAT, { name: 'Mẹ' });
    await settle();
    ringing.peers[0]!.gatherNow();
    await started;
    expect(button(ringing, 'share')).toBeNull();
  });

  it('CAL-12: claims, then sends the screen on the second slot', async () => {
    let claimed: (v: unknown) => void = () => undefined;
    const t = desk({ api: { callScreen: vi.fn(() => new Promise((resolve) => { claimed = resolve; })) } });
    await answered(t);
    await press(t, 'share');
    expect(t.api.callScreen).toHaveBeenCalledWith(ID, true);
    expect(sent(t)).toEqual([]);   // nothing goes out before the server says it is yours
    claimed(ok(undefined));
    await settle();
    expect(sent(t)).toEqual([t.screens[0]!.track]);
    expect(t.peers[0]!.video[0]!.sent).toEqual([]);
    expect(t.screens[0]!.track.contentHint).toBe('detail');
    expect(t.peers[0]!.video[1]!.parameters).toMatchObject({ degradationPreference: 'maintain-resolution' });
    expect(button(t, 'share')!.getAttribute('aria-pressed')).toBe('true');
    expect(button(t, 'share')!.textContent).toContain('Dừng');
    expect(t.text()).toContain('Bạn đang chia sẻ màn hình. Mẹ thấy những gì bạn chọn.');
  });

  it('CAL-12: asks for no sound of Gom’s own, or only a tab’s', async () => {
    const can = desk({ restrictsOwnAudio: true });
    await answered(can);
    await press(can, 'share');
    // The computer's sound unprocessed: a browser's voice filters would work on a film's sound too.
    const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    expect(can.screens[0]!.options).toEqual({ video: true, audio: { ...raw, restrictOwnAudio: true }, systemAudio: 'include', selfBrowserSurface: 'exclude' });

    const cannot = desk();
    await answered(cannot);
    await press(cannot, 'share');
    expect(cannot.screens[0]!.options).toEqual({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, systemAudio: 'exclude', windowAudio: 'exclude', selfBrowserSurface: 'exclude' });
  });

  it('CAL-12: stops by the button and by the browser’s own stop', async () => {
    const t = desk();
    await answered(t);
    await press(t, 'share');
    await press(t, 'share');
    expect(t.screens[0]!.track.stopped).toBe(true);
    expect(sent(t).at(-1)).toBeNull();
    expect(t.api.callScreen).toHaveBeenLastCalledWith(ID, false);
    expect(button(t, 'share')!.getAttribute('aria-pressed')).toBe('false');

    await press(t, 'share');
    t.screens[1]!.track.onended!();
    await settle();
    expect(t.screens[1]!.track.stopped).toBe(true);
    expect(sent(t).at(-1)).toBeNull();
    expect(t.api.callScreen).toHaveBeenLastCalledWith(ID, false);
    expect(button(t, 'share')!.textContent).toContain('Chia sẻ');
  });

  it('CAL-22: says who is sharing when refused', async () => {
    const t = desk({ api: { callScreen: vi.fn(async () => fail('screen_taken', 409)) } });
    await answered(t);
    await press(t, 'share');
    expect(t.screens[0]!.track.stopped).toBe(true);
    expect(sent(t)).toEqual([]);
    expect(t.text()).toContain('Mẹ đang chia sẻ màn hình');
    expect(t.api.callScreen).toHaveBeenCalledTimes(1);   // not yours: nothing to give back
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: false });
    expect(t.text()).not.toContain('Mẹ đang chia sẻ màn hình');
  });

  it('CAL-12: gives the claim back, and says why, when it could not be told', async () => {
    const callScreen = vi.fn(async (_id: string, on: boolean) => (on ? fail('network', 0) : ok(undefined)));
    const t = desk({ api: { callScreen } });
    await answered(t);
    await press(t, 'share');
    expect(t.screens[0]!.track.stopped).toBe(true);
    expect(sent(t)).toEqual([]);
    expect(callScreen).toHaveBeenLastCalledWith(ID, false);   // the server may have heard the first
    expect(t.text()).toContain('mạng');
    expect(t.text()).not.toContain('đang chia sẻ màn hình');
  });

  it('CAL-12: says that nothing was shared when the picker is cancelled or the browser refuses, which look the same', async () => {
    const display = vi.fn(async (): Promise<MediaStream> => { throw new DOMException('no', 'NotAllowedError'); });
    const t = desk({ display });
    await answered(t);
    await press(t, 'share');
    expect(t.api.callScreen).not.toHaveBeenCalled();
    expect(t.host.querySelector('[role="status"].call-note')!.textContent).toBe(
      'Chưa chia sẻ màn hình nào. Nếu không thấy danh sách màn hình để chọn, hãy cho trình duyệt quyền chia sẻ màn hình.');
    expect(t.host.querySelector('[role="alert"]')).toBeNull();
    await press(t, 'share');
    expect(display).toHaveBeenCalledTimes(2);
  });

  it('CAL-12: drops that line when the other side starts sharing', async () => {
    const t = desk({ display: async (): Promise<MediaStream> => { throw new Error('no'); } });
    await answered(t);
    await press(t, 'share');
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: true });
    await settle();
    expect(t.text()).not.toContain('Chưa chia sẻ màn hình nào');
  });

  it('CAL-14: takes the "nothing was shared" line off by itself after 8 seconds, and shows it again for the next closed picker', async () => {
    const t = desk({ display: async (): Promise<MediaStream> => { throw new Error('no'); } });
    await answered(t);
    await press(t, 'share');
    expect(t.text()).toContain('Chưa chia sẻ màn hình nào');
    await t.pass(8000 - 100);
    expect(t.text()).toContain('Chưa chia sẻ màn hình nào');
    await t.pass(200);
    expect(t.text()).not.toContain('Chưa chia sẻ màn hình nào');
    expect(t.host.querySelector('.call-note')).toBeNull();
    await press(t, 'share');
    expect(t.text()).toContain('Chưa chia sẻ màn hình nào');
  });

  it('CAL-14: does not start the time again when something else changes meanwhile, and starts it again when the picker is closed once more', async () => {
    const t = desk({ display: async (): Promise<MediaStream> => { throw new Error('no'); } });
    await answered(t);
    await press(t, 'share');
    await t.pass(5000);
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: false });   // the screen changes (not "nothing shared" itself)
    await settle();
    await t.pass(8000 - 5000 + 100);
    expect(t.text()).not.toContain('Chưa chia sẻ màn hình nào');   // 8 s after it came, not after the change
    await press(t, 'share');
    await t.pass(5000);
    await press(t, 'share');   // closed once more
    await t.pass(5000);
    expect(t.text()).toContain('Chưa chia sẻ màn hình nào');   // 5 s after the second, not 10 s after the first
    await t.pass(8000 - 5000 + 100);
    expect(t.text()).not.toContain('Chưa chia sẻ màn hình nào');
  });

  it('CAL-14: takes the "cannot" notes off by themselves too (a button that does nothing here), and clears them at once on the next press', async () => {
    const old = setup({ api: api(false) });
    await answered(old);
    await press(old, 'share');
    expect(old.text()).toContain('Mẹ chưa xem được màn hình');
    await old.pass(8000 - 100);
    expect(old.text()).toContain('Mẹ chưa xem được màn hình');
    await old.pass(200);
    expect(old.text()).not.toContain('Mẹ chưa xem được màn hình');
    await press(old, 'share');
    expect(old.text()).toContain('Mẹ chưa xem được màn hình');
    await old.pass(8000 - 100);
    await press(old, 'share');   // pressed again: the time starts again
    await old.pass(8000 - 100);
    expect(old.text()).toContain('Mẹ chưa xem được màn hình');
  });

  it('CAL-14: clears the last "cannot" at once when another button is pressed that works (the camera), without waiting for the time', async () => {
    const old = setup({ api: api(false) });
    await answered(old);
    await press(old, 'share');
    expect(old.text()).toContain('Mẹ chưa xem được màn hình');
    await press(old, 'camera');
    expect(old.cameras).toHaveLength(1);
    expect(old.text()).not.toContain('Mẹ chưa xem được màn hình');
  });

  it('CAL-14: does not bring back an old "they are already sharing" line when they share again later', async () => {
    const t = desk();
    await answered(t);
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: true });
    await settle();
    await press(t, 'share');   // refused: they are sharing
    expect(t.text()).toContain('Mẹ đang chia sẻ màn hình');
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: false });
    await settle();
    expect(t.text()).not.toContain('Mẹ đang chia sẻ màn hình');
    await press(t, 'share');   // now it goes through
    await press(t, 'share');   // and ends
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: true });
    await settle();
    expect(t.host.querySelector('[role="alert"]')).toBeNull();   // no line about a press that was long ago
  });

  // no requirement: a timer or listener cleaned up
  it('leaves no timer running when the call ends with a note on the screen', async () => {
    const t = desk({ display: async (): Promise<MediaStream> => { throw new Error('no'); } });
    await answered(t);
    await press(t, 'share');
    await press(t, 'hang');
    await t.pass(16000);
    expect(t.host.querySelector('.call-note')).toBeNull();
  });

  it('CAL-12: tells the person called that the old device may be theirs, not the caller\'s', async () => {
    const t = setup({ api: api(false) });
    await pickedUp(t);
    await press(t, 'share');
    expect(t.host.querySelector('.call-note')!.textContent).toBe(
      'Cuộc gọi này không chia sẻ màn hình được. Một thiết bị còn dùng Gom bản cũ, có thể là của bạn.');
  });

  it('CAL-12: opens one picker at a time, inside the click', async () => {
    const display = vi.fn(() => new Promise<MediaStream>(() => undefined));
    const t = desk({ display });
    await answered(t);
    button(t, 'share')!.click();
    expect(display).toHaveBeenCalledTimes(1);   // the browser only opens it while the click is being handled
    button(t, 'share')!.click();
    await settle();
    expect(display).toHaveBeenCalledTimes(1);
  });

  it('CAL-12: lets the capture go when the call ends with the picker open', async () => {
    let picked: (stream: MediaStream) => void = () => undefined;
    const track = { stopped: false, stop() { this.stopped = true; } };
    const t = desk({ display: () => new Promise<MediaStream>((resolve) => { picked = resolve; }) });
    await answered(t);
    await press(t, 'share');
    await press(t, 'hang');
    picked({ getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream);
    await settle();
    expect(track.stopped).toBe(true);
    expect(t.api.callScreen).not.toHaveBeenCalled();
  });

  it('CAL-12: lets the capture go when the call ends while sharing', async () => {
    const t = desk();
    await answered(t);
    await press(t, 'share');
    t.calls.frame({ kind: 'ended', id: ID, c: CHAT, outcome: 'completed' });
    expect(t.screens[0]!.track.stopped).toBe(true);
  });

  it('CAL-12: claims again after the socket comes back', async () => {
    const t = desk({ api: { getCall: vi.fn(async () => ok(info({ state: 'active' }))) } });
    await answered(t);
    t.calls.resync();
    await settle();
    expect(t.api.callScreen).not.toHaveBeenCalled();   // nothing shared, nothing claimed
    await press(t, 'share');
    t.calls.resync();
    await settle();
    expect(t.api.callScreen.mock.calls).toEqual([[ID, true], [ID, true]]);
  });

  it('CAL-12: stops when the other side has taken over meanwhile', async () => {
    const callScreen = vi.fn().mockResolvedValueOnce(ok(undefined)).mockResolvedValueOnce(fail('screen_taken', 409)).mockResolvedValue(ok(undefined));
    const t = desk({ api: { callScreen, getCall: vi.fn(async () => ok(info({ state: 'active', peerScreen: true }))) } });
    await answered(t);
    await press(t, 'share');
    t.calls.resync();
    await settle();
    expect(t.screens[0]!.track.stopped).toBe(true);
    expect(sent(t).at(-1)).toBeNull();
    expect(t.text()).toContain('Mẹ đang chia sẻ màn hình');
  });

  it('CAL-22: lowers the camera while sharing and puts it back', async () => {
    const t = desk();
    await answered(t, true);
    const limit = (slot: number) => t.peers[0]!.video[slot]!.parameters.encodings[0]!.maxBitrate;
    expect(limit(0)).toBe(1_500_000);
    await press(t, 'share');
    expect(limit(0)).toBe(500_000);
    expect(limit(1)).toBe(2_500_000);
    await press(t, 'camera');
    await press(t, 'camera');
    expect(limit(0)).toBe(500_000);   // a camera turned on again while sharing stays low
    await press(t, 'share');
    expect(limit(0)).toBe(1_500_000);
  });

  it('CAL-12: keeps sharing while the call is minimised or the page hidden', async () => {
    const t = desk();
    await answered(t);
    await press(t, 'share');
    t.calls.hidden(true);
    await press(t, 'minimise');
    expect(t.screens[0]!.track.stopped).toBe(false);
    expect(t.api.callScreen).toHaveBeenCalledTimes(1);
  });
});

describe('screen sharing: their screen', () => {
  it('CAL-22: greys the button while they share, and says who is sharing when pressed', async () => {
    const t = desk();
    await answered(t);
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: true });
    expect(button(t, 'share')!.getAttribute('aria-disabled')).toBe('true');
    await press(t, 'share');
    expect(t.screens).toHaveLength(0);
    expect(t.text()).toContain('Mẹ đang chia sẻ màn hình');
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: false });
    expect(button(t, 'share')!.getAttribute('aria-disabled')).toBeNull();
    expect(t.text()).not.toContain('Mẹ đang chia sẻ màn hình');
  });

  it('CAL-12: shows their screen only while the server says so', async () => {
    const t = desk();
    await answered(t);
    const shown = () => (t.host.querySelector<HTMLVideoElement>('.call-picture')?.srcObject as unknown as { of: MediaStreamTrack } | undefined)?.of;
    expect(shown()).toBeUndefined();
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: true });
    expect(shown()).toBe(t.peers[0]!.video[1]!.receiver.track);
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: false });
    expect(shown()).toBeUndefined();
  });

  it('CAL-12: takes it from the call read after the socket comes back, and when answering', async () => {
    const t = desk({ api: { getCall: vi.fn(async () => ok(info({ state: 'active', peerScreen: true }))) } });
    await answered(t);
    expect(t.host.querySelector('.call-picture')).toBeNull();
    t.calls.resync();
    await settle();
    expect(t.host.querySelector('.call-picture')).not.toBeNull();

    const called = desk({ api: { getCall: vi.fn(async () => ok(info({ offer: SCREEN_OFFER, peerScreen: true }))) } });
    await pickedUp(called);
    expect(called.host.querySelector('.call-picture')).not.toBeNull();
  });
});

describe('screen sharing: the computer’s sound', () => {
  /** What has been put in the voice's place, in order. */
  const voice = (t: T) => t.peers[0]!.sound.sent;
  const voiceLimit = (t: T) => t.peers[0]!.sound.parameters.encodings[0]!.maxBitrate;

  async function sharing(over: Over = {}) {
    const t = desk({ screenSound: true, ...over });
    await answered(t);
    await press(t, 'share');
    return t;
  }

  it('CAL-12: mixes the computer’s sound into the voice while sharing', async () => {
    const t = await sharing();
    expect(t.mixes).toHaveLength(1);
    expect(t.mixes[0]!.mic).toBe(t.track);
    expect(t.mixes[0]!.computer).toBe(t.screens[0]!.sound);
    expect(voice(t)).toEqual([t.mixes[0]!.track]);
    expect(voiceLimit(t)).toBe(96_000);
    // Sharp all the same: a shared tab comes with its sound ticked, and favouring motion blurred its text.
    expect(t.screens[0]!.track.contentHint).toBe('detail');
    expect(t.peers[0]!.video[1]!.parameters).toMatchObject({ degradationPreference: 'maintain-resolution' });
  });

  it('CAL-12: leaves the voice alone when the picker gave no sound', async () => {
    const t = await sharing({ screenSound: false });
    expect(t.mixes).toHaveLength(0);
    expect(voice(t)).toEqual([]);
    expect(voiceLimit(t)).toBeUndefined();
    await press(t, 'share');
    expect(voice(t)).toEqual([]);
  });

  it('CAL-12: puts the microphone back on stop', async () => {
    const t = await sharing();
    await press(t, 'share');
    expect(voice(t).at(-1)).toBe(t.track);
    expect(t.mixes[0]!.closed).toBe(true);
    expect(voiceLimit(t)).toBeUndefined();
    expect(t.screens[0]!.sound!.stopped).toBe(true);
  });

  it('CAL-22: keeps the computer’s sound when the microphone is muted', async () => {
    const t = await sharing();
    await press(t, 'mute');
    expect(t.track.enabled).toBe(false);   // silence into the mix
    expect(t.mixes[0]!.computer).not.toMatchObject({ enabled: false });
    expect(t.mixes[0]!.track.enabled).toBe(true);
    expect(voice(t)).toEqual([t.mixes[0]!.track]);
    expect(t.mixes[0]!.closed).toBe(false);
  });

  it('CAL-12: tells the sharer when the computer’s sound ends by itself, until the share is stopped', async () => {
    const t = await sharing();
    expect(t.host.textContent).not.toContain('Âm thanh từ máy tính đã ngắt');
    t.screens[0]!.sound!.onended!();
    await settle();
    expect(t.host.textContent).toContain('Âm thanh từ máy tính đã ngắt');
    await press(t, 'share');
    expect(t.host.textContent).not.toContain('Âm thanh từ máy tính đã ngắt');
  });

  it('CAL-12: closes the mix when the call ends', async () => {
    const t = await sharing();
    await press(t, 'hang');
    expect(t.mixes[0]!.closed).toBe(true);
  });

  it('CAL-12: shares without sound when the browser cannot mix it', async () => {
    const t = await sharing({ mix: () => { throw new Error('no'); } });
    expect(sent(t)).toEqual([t.screens[0]!.track]);
    expect(voice(t)).toEqual([]);
    expect(voiceLimit(t)).toBeUndefined();
    expect(t.screens[0]!.track.contentHint).toBe('detail');
  });
});

/** Gives an element the measures jsdom does not. */
function measured(el: Element, values: Record<string, number>) {
  for (const [name, value] of Object.entries(values)) Object.defineProperty(el, name, { value, configurable: true });
}

describe('screen sharing: how their screen looks', () => {
  const box = (t: T) => t.host.querySelector('.call-box')!;
  const trackOf = (el: Element | null) => ((el as HTMLVideoElement | null)?.srcObject as unknown as { of: MediaStreamTrack } | undefined)?.of;
  const theirScreen = (t: T, on: boolean) => t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on });
  const theirCamera = (t: T, on: boolean) => t.calls.frame({ kind: 'camera', id: ID, c: CHAT, on });

  async function watching(video = false, over: Over = {}) {
    const t = desk(over);
    await answered(t, video);
    theirScreen(t, true);
    await settle();
    return t;
  }

  it('CAL-26: fills the card, whole and unmirrored', async () => {
    const t = await watching();
    expect(box(t).hasAttribute('data-screen')).toBe(true);
    expect(box(t).classList).toContain('with-picture');
    const picture = box(t).querySelector('.call-picture')!;
    expect(picture.classList).toContain('screen');
    expect(picture.classList).not.toContain('front');
    expect(trackOf(picture)).toBe(t.peers[0]!.video[1]!.receiver.track);
    expect(picture.parentElement!.classList).toContain('call-stage');   // what clips it once it is looked at closer
    theirScreen(t, false);
    expect(box(t).hasAttribute('data-screen')).toBe(false);
  });

  it('CAL-26: puts both cameras in small tiles beside it', async () => {
    const t = await watching(true);
    theirCamera(t, true);
    const peer = box(t).querySelector('.call-self.peer video')!;
    expect(trackOf(peer)).toBe(t.peers[0]!.video[0]!.receiver.track);
    expect(peer.classList).not.toContain('front');
    expect(trackOf(box(t).querySelector('.call-self:not(.peer) video'))).toBe(t.cameras[0]!.track);
    expect(trackOf(box(t).querySelector('.call-picture'))).toBe(t.peers[0]!.video[1]!.receiver.track);

    theirScreen(t, false);   // their camera takes the card back
    expect(box(t).querySelector('.call-self.peer')).toBeNull();
    expect(trackOf(box(t).querySelector('.call-picture'))).toBe(t.peers[0]!.video[0]!.receiver.track);
  });

  it('CAL-26: shows no empty tiles with both cameras off', async () => {
    const t = await watching();
    expect(box(t).querySelectorAll('.call-self')).toHaveLength(0);
    expect(box(t).querySelector('.call-picture')).not.toBeNull();
  });

  // no requirement: layout and look, from design/design-notes.md
  it('turns each tile with its own camera', async () => {
    const t = await watching(true);
    theirCamera(t, true);
    const [peer, mine] = [...box(t).querySelectorAll('.call-self')];
    const video = mine!.querySelector('video')!;
    measured(video, { videoWidth: 1280, videoHeight: 720 });
    video.dispatchEvent(new Event('resize'));
    expect(mine!.hasAttribute('data-wide')).toBe(true);
    expect(peer!.hasAttribute('data-wide')).toBe(false);
  });

  it('CAL-24: shows that you are sharing on the minimised bar', async () => {
    const t = desk();
    await answered(t);
    const marked = () => t.host.querySelector('.call-bar [aria-label="Đang chia sẻ màn hình"]');
    await press(t, 'minimise');
    expect(marked()).toBeNull();
    await press(t, 'open');
    await press(t, 'share');
    await press(t, 'minimise');
    expect(marked()).not.toBeNull();
  });

  /** The screen on the card, 400 by 800 with the picture 300 high in the middle, and one turn of the wheel over it. */
  function wheel(t: T) {
    const picture = box(t).querySelector<HTMLVideoElement>('.call-picture')!;
    measured(picture.parentElement!, { clientWidth: 400, clientHeight: 800 });
    measured(picture, { offsetLeft: 0, offsetTop: 250, offsetWidth: 400, offsetHeight: 300 });
    picture.dispatchEvent(new WheelEvent('wheel', { deltaY: -600, bubbles: true, cancelable: true }));
    return picture;
  }

  it('CAL-24: is looked at closer with the wheel', async () => {
    const t = await watching();
    expect(wheel(t).style.transform).toContain('scale(');
  });

  it('CAL-24: is looked at closer with two fingers', async () => {
    const t = await watching();
    const picture = box(t).querySelector<HTMLVideoElement>('.call-picture')!;
    measured(picture.parentElement!, { clientWidth: 400, clientHeight: 800 });
    measured(picture, { offsetLeft: 0, offsetTop: 250, offsetWidth: 400, offsetHeight: 300 });
    const fingers = (type: string, apart: number) => picture.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }),
      { touches: [{ clientX: 200 - apart / 2, clientY: 400 }, { clientX: 200 + apart / 2, clientY: 400 }] }));
    fingers('touchstart', 100);
    fingers('touchmove', 200);
    expect(picture.style.transform).toContain('scale(2)');
  });

  it('CAL-24: is as shown again after the window changes size, or another picture takes its place', async () => {
    const t = await watching();
    const picture = wheel(t);
    const first = picture.style.transform;
    expect(first).toContain('scale(');
    window.dispatchEvent(new Event('resize'));
    expect(picture.style.transform).toBe('');

    wheel(t);
    theirCamera(t, true);
    theirScreen(t, false);
    expect(box(t).querySelector<HTMLElement>('.call-picture')!.style.transform).toBe('');
    theirScreen(t, true);
    expect(box(t).querySelector<HTMLElement>('.call-picture')!.style.transform).toBe('');
    // Nothing left over: the first turn of the wheel zooms only as much as it did the first time.
    expect(wheel(t).style.transform).toBe(first);
  });
});

describe('screen sharing: the picture stays put', () => {
  // no requirement: how the page redraws
  it('gives a player its stream once, not again on every redraw: each time would restart it, which flickers', async () => {
    const t = desk();
    await answered(t, true);
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: true });
    await settle();
    const players = [...t.host.querySelectorAll('video')];
    expect(players.length).toBeGreaterThan(1);   // their screen and your own camera
    let again = 0;
    for (const v of players) {
      const stream = v.srcObject;
      Object.defineProperty(v, 'srcObject', { configurable: true, get: () => stream, set: () => { again++; } });
    }
    await press(t, 'mute');
    await press(t, 'mute');
    expect(again).toBe(0);
  });
});

describe('screen sharing: the name and buttons over their screen', () => {
  const theirScreen = async (over: Over = {}) => {
    const t = desk(over);
    await answered(t);
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: true });
    await settle();
    return t;
  };
  const box = (t: T) => t.host.querySelector<HTMLElement>('.call-box[data-screen]')!;
  const idle = (t: T) => box(t).hasAttribute('data-idle');

  it('CAL-26: shows them at first, fades them after a few seconds of nothing, and shows them again at the pointer, a key or the focus', async () => {
    expect(CONTROLS_MS).toBe(3000);
    const t = await theirScreen();
    expect(idle(t)).toBe(false);
    await t.pass(CONTROLS_MS - 100);
    expect(idle(t)).toBe(false);
    await t.pass(200);
    expect(idle(t)).toBe(true);
    for (const type of ['pointermove', 'pointerdown', 'keydown', 'focusin']) {
      t.host.dispatchEvent(new Event(type, { bubbles: true }));
      expect(idle(t), type).toBe(false);
      await t.pass(CONTROLS_MS + 100);
      expect(idle(t), `after ${type}`).toBe(true);
    }
  });

  it('CAL-26: starts the wait again at each move, so they stay while the pointer is moving (the wait of an earlier move does not fade them)', async () => {
    const t = await theirScreen();
    const move = () => t.host.dispatchEvent(new Event('pointermove', { bubbles: true }));
    move();
    await t.pass(CONTROLS_MS - 500);
    move();
    await t.pass(1000);   // past the first move's wait, inside the second's
    expect(idle(t)).toBe(false);
    await t.pass(CONTROLS_MS);
    expect(idle(t)).toBe(true);
  });

  it('CAL-26: shows them for a new note, which lies over the picture, and fades them again after it', async () => {
    const t = await theirScreen();
    await t.pass(CONTROLS_MS + 100);
    expect(idle(t)).toBe(true);
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: false });
    await settle();
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: true });
    await settle();
    // Someone pressed "Chia sẻ" while they are sharing: that is a note, and it must be read.
    await t.pass(CONTROLS_MS + 100);
    expect(idle(t)).toBe(true);
    await press(t, 'share');
    expect(t.host.querySelector('.call-note')).not.toBeNull();
    expect(idle(t)).toBe(false);
    await t.pass(CONTROLS_MS + 100);
    expect(idle(t)).toBe(true);
  });

  it('CAL-26: keeps no timer going once their screen is gone or the call is over, and fades nothing on a phone', async () => {
    const t = await theirScreen();
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: false });
    await settle();
    await t.pass(CONTROLS_MS * 2);
    expect(t.host.querySelector('.call-box[data-screen]')).toBeNull();
    const phone = await theirScreen({ phone: true });
    await phone.pass(CONTROLS_MS * 3);
    expect(idle(phone)).toBe(false);
  });
});
