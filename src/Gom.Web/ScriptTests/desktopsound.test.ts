import { describe, expect, it, vi } from 'vitest';
import { createDesktop, type DesktopPort } from '../Scripts/desktop.js';
import { addToShare, sharedSoundTrack, type Devices } from '../Scripts/desktopsound.js';

/** A track that can be stopped, and tells its listeners when it ends. */
function fakeTrack(kind: string) {
  const listeners: Array<() => void> = [];
  return {
    kind, stopped: 0,
    stop() { this.stopped++; },
    addEventListener: (_type: string, f: () => void) => { listeners.push(f); },
    end: () => { for (const f of listeners) f(); },
  };
}
const asTrack = (t: ReturnType<typeof fakeTrack>) => t as unknown as MediaStreamTrack;
function fakeShare() {
  const tracks: unknown[] = [];
  return { share: { addTrack: (t: unknown) => { tracks.push(t); } } as unknown as MediaStream, tracks };
}
const LABEL = 'Gom-shared-sound';
function devices(over: { label?: string; track?: ReturnType<typeof fakeTrack> | null; opens?: boolean } = {}) {
  const audio = over.track === undefined ? fakeTrack('audio') : over.track;
  const getUserMedia = vi.fn((_c: MediaStreamConstraints) => (over.opens === false ? Promise.reject(new Error('busy')) : Promise.resolve({ getAudioTracks: () => (audio === null ? [] : [audio]) } as unknown as MediaStream)));
  const media: Devices = {
    enumerateDevices: () => Promise.resolve([{ kind: 'audioinput', label: 'Built-in', deviceId: 'a' }, { kind: 'audioinput', label: over.label ?? LABEL, deviceId: 'sound-id' }] as MediaDeviceInfo[]),
    getUserMedia,
  };
  return { media, getUserMedia, audio };
}

describe('sharedSoundTrack', () => {
  it('CAL-12: opens the microphone with that label, with no voice processing, and gives its track', async () => {
    const d = devices();
    expect(await sharedSoundTrack(LABEL, d.media)).toBe(d.audio);
    expect(d.getUserMedia).toHaveBeenCalledWith({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, deviceId: { exact: 'sound-id' }, channelCount: 2 } });
  });
  it('CAL-12: does not take a device of another kind that has the same label', async () => {
    const d = devices();
    const media: Devices = { ...d.media, enumerateDevices: () => Promise.resolve([{ kind: 'audiooutput', label: LABEL, deviceId: 'speaker' }] as MediaDeviceInfo[]) };
    expect(await sharedSoundTrack(LABEL, media)).toBeNull();
  });
  it('CAL-12: gives nothing when there is no such microphone, it cannot be opened, or it has no track', async () => {
    expect(await sharedSoundTrack(LABEL, devices({ label: 'Other' }).media)).toBeNull();
    expect(await sharedSoundTrack(LABEL, devices({ opens: false }).media)).toBeNull();
    expect(await sharedSoundTrack(LABEL, devices({ track: null }).media)).toBeNull();
  });
});

describe('addToShare', () => {
  it('CAL-12: adds the track, and tells once when the page stops it', () => {
    const { share, tracks } = fakeShare();
    const track = fakeTrack('audio');
    const ended = vi.fn();
    addToShare(share, asTrack(track), ended);
    expect(tracks).toEqual([track]);
    asTrack(track).stop();
    asTrack(track).stop();
    expect(ended).toHaveBeenCalledOnce();
    expect(track.stopped).toBe(2);
  });
  it('CAL-12: tells when the track ends by itself', () => {
    const track = fakeTrack('audio');
    const ended = vi.fn();
    addToShare(fakeShare().share, asTrack(track), ended);
    track.end();
    expect(ended).toHaveBeenCalledOnce();
  });
});

describe('desktop.display: a share with the app\'s sound', () => {
  function setup(opts: Parameters<typeof devices>[0] = {}, app?: (say: (m: unknown) => void) => void) {
    const sent: Array<Record<string, unknown>> = [];
    const port: DesktopPort = { postMessage: (m) => { sent.push(JSON.parse(m) as Record<string, unknown>); }, onmessage: null };
    const say = (m: unknown) => port.onmessage?.({ data: JSON.stringify(m) });
    const desktop = createDesktop(port);
    const { share, tracks } = fakeShare();
    const d = devices(opts);
    const display = desktop.display(() => { app?.(say); return Promise.resolve(share); }, d.media);
    return { display, sent, tracks, d, say };
  }
  it('CAL-12: adds the sound the app made for this share, and tells the app when the share ends', async () => {
    const t = setup({}, (say) => say({ t: 'sound', label: LABEL }));
    await t.display({ video: true });
    expect(t.tracks).toEqual([t.d.audio]);
    asTrack(t.d.audio!).stop();
    expect(t.sent.filter((m) => m['t'] === 'soundoff')).toHaveLength(1);
  });
  it('CAL-12: leaves the share as it is when the app made no sound', async () => {
    const t = setup();
    await t.display({ video: true });
    expect(t.tracks).toEqual([]);
    expect(t.d.getUserMedia).not.toHaveBeenCalled();
  });
  it('CAL-12: does not carry one share\'s sound over to the next', async () => {
    const t = setup({}, undefined);
    t.say({ t: 'sound', label: LABEL });
    await t.display({ video: true });
    expect(t.tracks).toEqual([]);
  });
  it('CAL-12: tells the app to take the sound away when it cannot be opened', async () => {
    const t = setup({ opens: false }, (say) => say({ t: 'sound', label: LABEL }));
    await t.display({ video: true });
    expect(t.tracks).toEqual([]);
    expect(t.sent.filter((m) => m['t'] === 'soundoff')).toHaveLength(1);
  });
});
