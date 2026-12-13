import { describe, expect, it, vi } from 'vitest';
import { CHAT, ID, info, servers, setup } from './call-setup.js';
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
  it('offers two video slots only when the other side shows a screen', async () => {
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

  it('sends on the second video slot when the person called', async () => {
    const t = desk({ api: { getCall: vi.fn(async () => ok(info({ offer: SCREEN_OFFER }))) } });
    await pickedUp(t);
    expect(t.peers[0]!.video.map((v) => v.direction)).toEqual(['sendrecv', 'sendrecv']);
    await press(t, 'share');
    expect(sent(t)).toEqual([t.screens[0]!.track]);
    expect(t.peers[0]!.video[0]!.sent).toEqual([]);
  });
});

describe('screen sharing: your screen', () => {
  it('has no share button on a phone, without a screen picker, or before the call is answered', async () => {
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

  it('claims, then sends the screen on the second slot', async () => {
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

  it('asks for no sound of Gom’s own, or only a tab’s', async () => {
    const can = desk({ restrictsOwnAudio: true });
    await answered(can);
    await press(can, 'share');
    expect(can.screens[0]!.options).toEqual({ video: true, audio: { restrictOwnAudio: true }, systemAudio: 'include', selfBrowserSurface: 'exclude' });

    const cannot = desk();
    await answered(cannot);
    await press(cannot, 'share');
    expect(cannot.screens[0]!.options).toEqual({ video: true, audio: true, systemAudio: 'exclude', windowAudio: 'exclude', selfBrowserSurface: 'exclude' });
  });

  it('stops by the button and by the browser’s own stop', async () => {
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

  it('says who is sharing when refused', async () => {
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

  it('gives the claim back, and says why, when it could not be told', async () => {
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

  it('does nothing when the picker is cancelled', async () => {
    const display = vi.fn(async (): Promise<MediaStream> => { throw new Error('cancelled'); });
    const t = desk({ display });
    await answered(t);
    await press(t, 'share');
    expect(t.api.callScreen).not.toHaveBeenCalled();
    expect(t.host.querySelector('[role="alert"]')).toBeNull();
    await press(t, 'share');
    expect(display).toHaveBeenCalledTimes(2);
  });

  it('opens one picker at a time, inside the click', async () => {
    const display = vi.fn(() => new Promise<MediaStream>(() => undefined));
    const t = desk({ display });
    await answered(t);
    button(t, 'share')!.click();
    expect(display).toHaveBeenCalledTimes(1);   // the browser only opens it while the click is being handled
    button(t, 'share')!.click();
    await settle();
    expect(display).toHaveBeenCalledTimes(1);
  });

  it('lets the capture go when the call ends with the picker open', async () => {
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

  it('lets the capture go when the call ends while sharing', async () => {
    const t = desk();
    await answered(t);
    await press(t, 'share');
    t.calls.frame({ kind: 'ended', id: ID, c: CHAT, outcome: 'completed' });
    expect(t.screens[0]!.track.stopped).toBe(true);
  });

  it('claims again after the socket comes back', async () => {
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

  it('stops when the other side has taken over meanwhile', async () => {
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

  it('lowers the camera while sharing and puts it back', async () => {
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

  it('keeps sharing while the call is minimised or the page hidden', async () => {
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
  it('shows their screen only while the server says so', async () => {
    const t = desk();
    await answered(t);
    const shown = () => (t.host.querySelector<HTMLVideoElement>('.call-picture')?.srcObject as unknown as { of: MediaStreamTrack } | undefined)?.of;
    expect(shown()).toBeUndefined();
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: true });
    expect(shown()).toBe(t.peers[0]!.video[1]!.receiver.track);
    t.calls.frame({ kind: 'screen', id: ID, c: CHAT, on: false });
    expect(shown()).toBeUndefined();
  });

  it('takes it from the call read after the socket comes back, and when answering', async () => {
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

  it('mixes the computer’s sound into the voice while sharing', async () => {
    const t = await sharing();
    expect(t.mixes).toHaveLength(1);
    expect(t.mixes[0]!.mic).toBe(t.track);
    expect(t.mixes[0]!.computer).toBe(t.screens[0]!.sound);
    expect(voice(t)).toEqual([t.mixes[0]!.track]);
    expect(voiceLimit(t)).toBe(96_000);
    expect(t.screens[0]!.track.contentHint).toBe('motion');
    expect(t.peers[0]!.video[1]!.parameters).toMatchObject({ degradationPreference: 'maintain-framerate' });
  });

  it('leaves the voice alone when the picker gave no sound', async () => {
    const t = await sharing({ screenSound: false });
    expect(t.mixes).toHaveLength(0);
    expect(voice(t)).toEqual([]);
    expect(voiceLimit(t)).toBeUndefined();
    await press(t, 'share');
    expect(voice(t)).toEqual([]);
  });

  it('puts the microphone back on stop', async () => {
    const t = await sharing();
    await press(t, 'share');
    expect(voice(t).at(-1)).toBe(t.track);
    expect(t.mixes[0]!.closed).toBe(true);
    expect(voiceLimit(t)).toBeUndefined();
    expect(t.screens[0]!.sound!.stopped).toBe(true);
  });

  it('keeps the computer’s sound when the microphone is muted', async () => {
    const t = await sharing();
    await press(t, 'mute');
    expect(t.track.enabled).toBe(false);   // silence into the mix
    expect(t.mixes[0]!.computer).not.toMatchObject({ enabled: false });
    expect(t.mixes[0]!.track.enabled).toBe(true);
    expect(voice(t)).toEqual([t.mixes[0]!.track]);
    expect(t.mixes[0]!.closed).toBe(false);
  });

  it('closes the mix when the call ends', async () => {
    const t = await sharing();
    await press(t, 'hang');
    expect(t.mixes[0]!.closed).toBe(true);
  });

  it('shares without sound when the browser cannot mix it', async () => {
    const t = await sharing({ mix: () => { throw new Error('no'); } });
    expect(sent(t)).toEqual([t.screens[0]!.track]);
    expect(voice(t)).toEqual([]);
    expect(voiceLimit(t)).toBeUndefined();
    expect(t.screens[0]!.track.contentHint).toBe('detail');
  });
});
