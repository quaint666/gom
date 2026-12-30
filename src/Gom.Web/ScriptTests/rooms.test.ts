import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioRoom, RoomJoin } from '../Scripts/api.js';
import { GATHER_MS, type PeerLike } from '../Scripts/calls/call.js';
import { createRooms, ROOM_RETRY_MS, TALK_EVERY_MS, type RoomApi, type RoomDeps } from '../Scripts/rooms/room.js';
import { FakePeer, fakeTrack } from './call-setup.js';
import { fail, flush, ok } from './helpers.js';

const GROUP = 'g-1';
const KITCHEN = { id: 'r-1', name: 'Kitchen' };
const huy = { id: 'u-huy', displayName: 'Huy', avatar: null, muted: false };
const linh = { id: 'u-linh', displayName: 'Linh', avatar: null, muted: true };
const joined = (people: RoomJoin['people'] = []): RoomJoin =>
  ({ people, sharing: null, iceServers: [{ urls: 'stun:stun.example:3478' }], relay: false, seconds: 10_800, aliveSeconds: 30 });
const inside = (p: typeof huy, over: Partial<RoomJoin['people'][number]> = {}) => ({ ...p, relayOnly: false, youBlocked: false, ...over });
const listed = (people: (typeof huy)[]): AudioRoom => ({ ...KITCHEN, createdBy: 'u-me', sharing: null, people: [...people, { id: 'u-me', displayName: 'Mẹ', avatar: null, muted: false }] });
const offerFrom = (from: string, sdp = 'v=0 their offer\na=fingerprint:one', relayOnly = false) =>
  ({ kind: 'signal' as const, room: KITCHEN.id, from, type: 'offer' as const, sdp, relayOnly });

function setup(over: { people?: RoomJoin['people']; inCall?: boolean; api?: Partial<{ [K in keyof RoomApi]: ReturnType<typeof vi.fn> }>; mic?: () => Promise<MediaStream>; phone?: boolean; computerSound?: boolean; turner?: boolean } = {}) {
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  const peers: FakePeer[] = [];
  const track = fakeTrack();
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  const loud = new Set<unknown>();
  const sounds: { play: ReturnType<typeof vi.fn> }[] = [];
  let clock = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let next = 1;
  let inCall = over.inCall ?? false;
  let list: AudioRoom[] = [listed([huy])];
  const api = {
    rooms: vi.fn(async () => ok({ rooms: structuredClone(list) })),
    blocks: vi.fn(async () => ok([] as { id: string; displayName: string }[])),
    joinRoom: vi.fn(async () => ok(joined(over.people ?? [inside(huy)]))),
    leaveRoom: vi.fn(async () => ok(undefined)),
    roomAlive: vi.fn(async () => ok(undefined)),
    roomRelay: vi.fn(async () => ok({ iceServers: [], relay: false, seconds: 10_800 })),
    roomSignal: vi.fn(async () => ok(undefined)),
    roomMuted: vi.fn(async () => ok(undefined)),
    roomScreen: vi.fn(async () => ok(undefined)),
    ...over.api,
  };
  const guard = vi.fn<(on: boolean) => void>();
  const shown = fakeTrack(), heard = fakeTrack(), both = fakeTrack();
  const display = vi.fn(async () => {
    const audio = over.computerSound === true ? [heard] : [];
    return { getTracks: () => [shown, ...audio], getVideoTracks: () => [shown], getAudioTracks: () => audio } as unknown as MediaStream;
  });
  const mix = vi.fn(() => ({ track: both as unknown as MediaStreamTrack, close: vi.fn() }));
  let held = false;
  const turn = { lock: vi.fn(async () => undefined), unlock: vi.fn() };
  const awake = vi.fn<(on: boolean) => void>();
  const deps: RoomDeps = {
    api: api as unknown as RoomApi, host,
    peer: (config) => { const p = new FakePeer(config); peers.push(p); return p as unknown as PeerLike; },
    mic: over.mic ?? (async () => stream),
    player: () => { const s = { play: vi.fn() }; sounds.push(s); return s; },
    meter: (of) => ({ loud: () => loud.has(of), close: () => undefined }),
    inCall: () => inCall,
    guardLeaving: guard,
    display,
    restrictsOwnAudio: () => false,
    mix,
    picture: (t) => ({ of: t }) as unknown as MediaStream,
    phone: () => over.phone ?? false,
    ...(over.turner === false ? {} : { turn }),
    awake,
    sideways: () => held,
    timer: { set: (fn, ms) => { const id = next++; timers.set(id, { at: clock + ms, fn }); return id; }, clear: (id) => { timers.delete(id); } },
  };
  const pass = async (ms: number) => {
    await flush();   // what is already on its way sets its timers first
    const until = clock + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      timers.delete(due[0]);
      clock = due[1].at;
      due[1].fn();
      await flush();
    }
    clock = until;
    await flush();
  };
  const rooms = createRooms(deps);
  const text = () => host.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const press = async (what: string) => { host.querySelector<HTMLButtonElement>(`[data-room="${what}"]`)!.click(); await flush(); };
  const join = async () => { await rooms.join(GROUP, 'Family', KITCHEN); await pass(GATHER_MS); };
  return { rooms, api, host, peers, shown, both, display, mix, track, stream, sounds, loud, guard, text, press, join, pass, list: (to: AudioRoom[]) => { list = to; }, turn, awake, hold: (sideways: boolean) => { held = sideways; rooms.turned(); }, call: (on: boolean) => { inCall = on; } };
}

beforeEach(() => { document.body.dataset['lang'] = 'vi'; });

describe('being in an audio room', () => {
  it('THR-21: joining opens the microphone and offers to each person already there, with no ringing', async () => {
    const t = setup({ people: [inside(huy), inside(linh)] });
    t.list([listed([huy, linh])]);
    await t.join();
    expect(t.api.joinRoom).toHaveBeenCalledWith(KITCHEN.id);
    expect(t.peers).toHaveLength(2);
    expect(t.peers[0]!.tracks).toEqual([t.track]);
    expect(t.api.roomSignal.mock.calls.map((c) => [c[1], c[2]])).toEqual([['u-huy', 'offer'], ['u-linh', 'offer']]);
    expect(t.text()).toContain('Family · 3/6');
    expect(t.host.querySelectorAll('.room-face')).toHaveLength(3);
    expect(t.guard).toHaveBeenLastCalledWith(true);
  });

  it('THR-22: someone joining later is answered', async () => {
    const t = setup({ people: [] });
    await t.join();
    t.rooms.frame(offerFrom('u-huy'));
    await t.pass(GATHER_MS);
    expect(t.peers[0]!.remote).toEqual([{ type: 'offer', sdp: 'v=0 their offer\na=fingerprint:one' }]);
    expect(t.api.roomSignal).toHaveBeenCalledWith(KITCHEN.id, 'u-huy', 'answer', 'v=0 answer+addresses');
  });

  it('THR-22: their sound is played as it comes', async () => {
    const t = setup();
    await t.join();
    const theirs = {} as MediaStream;
    t.peers[0]!.ontrack!({ streams: [theirs] });
    expect(t.sounds[0]!.play).toHaveBeenLastCalledWith(theirs);
  });

  it('THR-7: the same person joining again, on a new certificate, gets a new connection', async () => {
    const t = setup({ people: [] });
    await t.join();
    t.rooms.frame(offerFrom('u-huy'));
    await t.pass(GATHER_MS);
    t.rooms.frame(offerFrom('u-huy', 'v=0 again\na=fingerprint:two'));
    await t.pass(GATHER_MS);
    expect(t.peers).toHaveLength(2);
    expect(t.peers[0]!.closed).toBe(true);
    expect(t.host.querySelectorAll('.room-face')).toHaveLength(2);
  });

  // no requirement: how the connection behaves when something goes wrong
  it('a connection that does not come up is offered again', async () => {
    const t = setup();
    await t.join();
    await t.pass(ROOM_RETRY_MS + GATHER_MS);
    expect(t.peers[0]!.offers).toEqual([undefined, { iceRestart: true }]);
    expect(t.api.roomSignal).toHaveBeenCalledTimes(2);
  });

  it('THR-22: whoever left is let go', async () => {
    const t = setup({ people: [inside(huy), inside(linh)] });
    t.list([listed([huy, linh])]);
    await t.join();
    t.list([listed([huy])]);
    t.rooms.changed(GROUP);
    await flush();
    expect(t.peers[1]!.closed).toBe(true);
    expect(t.sounds[1]!.play).toHaveBeenLastCalledWith(null);
    expect(t.host.querySelectorAll('.room-face')).toHaveLength(2);
  });

  it('THR-22: mute silences the microphone, says so to the others, and works from the bar', async () => {
    const t = setup();
    await t.join();
    await t.press('minimise');
    await t.press('mute');
    expect(t.track.enabled).toBe(false);
    expect(t.api.roomMuted).toHaveBeenLastCalledWith(KITCHEN.id, true);
    expect(t.host.querySelector('[data-room="mute"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('THR-22: minimised it is a bar with the room\'s name, and the bar opens the room', async () => {
    const t = setup();
    await t.join();
    await t.press('minimise');
    expect(t.host.querySelector('.call-screen')).toBeNull();
    expect(t.text()).toContain('Kitchen· 2 người');
    await t.press('open');
    expect(t.host.querySelector('.call-screen')).not.toBeNull();
  });

  it('THR-22: leaving closes every connection and the microphone', async () => {
    const t = setup();
    await t.join();
    await t.press('hang');
    expect(t.api.leaveRoom).toHaveBeenCalledWith(KITCHEN.id);
    expect(t.peers[0]!.closed).toBe(true);
    expect(t.track.stopped).toBe(true);
    expect(t.text()).toBe('');
    expect(t.guard).toHaveBeenLastCalledWith(false);
  });

  it('THR-22: the one who is talking has a ring', async () => {
    const t = setup();
    await t.join();
    const theirs = {} as MediaStream;
    t.peers[0]!.ontrack!({ streams: [theirs] });
    t.loud.add(theirs);
    await t.pass(TALK_EVERY_MS);
    expect(t.host.querySelector('[data-face="u-huy"]')!.hasAttribute('data-talking')).toBe(true);
    expect(t.host.querySelector('[data-face="me"]')!.hasAttribute('data-talking')).toBe(false);
  });

  it('THR-9: a blocked pair goes by the relay, and the one who blocked is warned', async () => {
    const t = setup({ people: [inside(huy, { relayOnly: true, youBlocked: true })] });
    await t.join();
    expect(t.peers[0]!.config.iceTransportPolicy).toBe('relay');
    expect(t.host.querySelector('[role="alert"]')!.textContent).toContain('Huy');
  });

  it('THR-9: who blocked is warned when the blocked one comes in later', async () => {
    const t = setup({ people: [], api: { blocks: vi.fn(async () => ok([{ id: 'u-huy', displayName: 'Huy' }])) } });
    await t.join();
    t.rooms.frame(offerFrom('u-huy', undefined, true));
    await flush();
    expect(t.peers[0]!.config.iceTransportPolicy).toBe('relay');
    expect(t.host.querySelector('[role="alert"]')!.textContent).toContain('Huy');
  });

  it('THR-19: during a one-to-one call, no room is joined and the microphone stays shut', async () => {
    const mic = vi.fn<() => Promise<MediaStream>>();
    const t = setup({ inCall: true, mic });
    await t.join();
    expect(mic).not.toHaveBeenCalled();
    expect(t.api.joinRoom).not.toHaveBeenCalled();
    expect(t.text()).toContain('Bạn đang trong một cuộc gọi khác.');
  });

  it('THR-3: a full room says so and lets the microphone go', async () => {
    const t = setup({ api: { joinRoom: vi.fn(async () => fail('room_full', 409)) } });
    await t.join();
    expect(t.text()).toContain('Phòng đã đầy.');
    expect(t.track.stopped).toBe(true);
    await t.press('close');
    expect(t.text()).toBe('');
  });

  it('THR-7: going to another room leaves the first, also when the second turns out full', async () => {
    const t = setup();
    await t.join();
    t.api.joinRoom.mockResolvedValueOnce(fail('room_full', 409) as never);
    await t.rooms.join(GROUP, 'Family', { id: 'r-2', name: 'Homework' });
    await flush();
    expect(t.api.leaveRoom).toHaveBeenCalledWith(KITCHEN.id);
    expect(t.peers[0]!.closed).toBe(true);
  });

  // no requirement: how the connection behaves when something goes wrong
  it('a refused microphone is said, and nothing is joined', async () => {
    const t = setup({ mic: async () => { throw new Error('denied'); } });
    await t.join();
    expect(t.text()).toContain('Gom cần micro để vào phòng.');
    expect(t.api.joinRoom).not.toHaveBeenCalled();
  });

  it('THR-7: taken over by another device: said, and everything is let go', async () => {
    const t = setup();
    await t.join();
    t.rooms.frame({ kind: 'over', room: KITCHEN.id, why: 'elsewhere' });
    expect(t.text()).toContain('Bạn đang ở trong phòng trên thiết bị khác.');
    expect(t.track.stopped).toBe(true);
    expect(t.api.leaveRoom).not.toHaveBeenCalled();
  });

  // no requirement: how the connection behaves when something goes wrong
  it('taken out by a call of one\'s own: the room just goes', async () => {
    const t = setup();
    await t.join();
    t.call(true);
    t.rooms.frame({ kind: 'over', room: KITCHEN.id, why: 'out' });
    expect(t.text()).toBe('');
    expect(t.track.stopped).toBe(true);
  });

  // no requirement: how the connection behaves when something goes wrong
  it('leaving before the server has answered leaves once it has', async () => {
    let answer: (v: unknown) => void = () => undefined;
    const t = setup({ api: { joinRoom: vi.fn(() => new Promise((r) => { answer = r; })) } });
    const going = t.rooms.join(GROUP, 'Family', KITCHEN);
    await flush();
    await t.press('hang');
    answer(ok(joined()));
    await going;
    expect(t.api.leaveRoom).toHaveBeenCalledWith(KITCHEN.id);
    expect(t.peers).toHaveLength(0);
  });
});

describe('sharing a screen in a room', () => {
  const share = async (t: ReturnType<typeof setup>) => { await t.press('share'); await t.pass(0); };
  const sent = (p: FakePeer) => p.video[0]!.sent.at(-1);
  const most = (p: FakePeer) => p.video[0]!.parameters.encodings[0]!.maxBitrate;

  it('THR-24: it goes to everyone inside, the upload shared out between them', async () => {
    const t = setup({ people: [inside(huy), inside(linh)] });
    t.list([listed([huy, linh])]);
    await t.join();
    await share(t);
    expect(t.api.roomScreen).toHaveBeenCalledWith(KITCHEN.id, true);
    expect(t.peers.map(sent)).toEqual([t.shown, t.shown]);
    expect(t.peers.map(most)).toEqual([1_250_000, 1_250_000]);
    expect(t.shown.contentHint).toBe('detail');
    expect(t.text()).toContain('Bạn đang chia sẻ màn hình');
  });

  it('THR-10: nothing goes out when it is someone else’s turn', async () => {
    const t = setup({ api: { roomScreen: vi.fn(async (_r: string, on: boolean) => (on ? fail('screen_taken', 409) : ok(undefined))) } });
    await t.join();
    await share(t);
    expect(sent(t.peers[0]!)).toBeUndefined();
    expect(t.shown.stopped).toBe(true);
    expect(t.host.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('THR-24: whoever comes in while you share gets it too', async () => {
    const t = setup({ people: [] });
    t.list([listed([])]);
    await t.join();
    await share(t);
    t.list([listed([huy])]);
    t.rooms.frame(offerFrom('u-huy', 'v=0 their offer video\na=fingerprint:one'));
    await t.pass(GATHER_MS);
    expect(sent(t.peers[0]!)).toBe(t.shown);
  });

  it('THR-24: stopping takes it back and gives the turn up', async () => {
    const t = setup({ computerSound: true });
    await t.join();
    await share(t);
    expect(t.peers[0]!.sound.sent.at(-1)).toBe(t.both);
    await share(t);
    expect(sent(t.peers[0]!)).toBeNull();
    expect(t.peers[0]!.sound.sent.at(-1)).toBe(t.track);
    expect(t.shown.stopped).toBe(true);
    expect(t.api.roomScreen).toHaveBeenLastCalledWith(KITCHEN.id, false);
  });

  it('THR-24: someone else’s screen is shown, under their name, while the server says they share', async () => {
    const t = setup();
    await t.join();
    expect(t.host.querySelector('video.screen')).toBeNull();
    t.list([{ ...listed([huy]), sharing: 'u-huy' }]);
    t.rooms.changed(GROUP);
    await flush();
    expect(t.host.querySelector('video.screen')).not.toBeNull();
    expect(t.text()).toContain('Huy đang chia sẻ màn hình');
    expect(t.host.querySelector('[data-room="share"]')!.getAttribute('aria-disabled')).toBe('true');
    t.list([listed([huy])]);
    t.rooms.changed(GROUP);
    await flush();
    expect(t.host.querySelector('video.screen')).toBeNull();
  });

  it('THR-24: a phone only watches', async () => {
    const t = setup({ phone: true });
    await t.join();
    expect(t.host.querySelector('[data-room="share"]')).toBeNull();
  });

  // no requirement: leaving lets the capture go at once
  it('leaving stops the capture', async () => {
    const t = setup();
    await t.join();
    await share(t);
    await t.press('hang');
    expect(t.shown.stopped).toBe(true);
  });
});

describe('watching a shared screen on a phone', () => {
  /** In the room on a phone, and Huy starts or stops sharing. */
  const theirs = async (t: ReturnType<typeof setup>, on: boolean) => {
    t.list([{ ...listed([huy]), sharing: on ? 'u-huy' : null }]);
    t.rooms.changed(GROUP);
    await flush();
  };
  const watching = async (over: { turner?: boolean } = {}) => {
    const t = setup({ phone: true, ...over });
    await t.join();
    await theirs(t, true);
    return t;
  };
  const there = (t: ReturnType<typeof setup>, what: string) => t.host.querySelector(`[data-room="${what}"]`) !== null;

  it('THR-27: held sideways it has the screen, the faces and a panel to mute, turn upright, minimise and leave', async () => {
    const t = await watching();
    t.hold(true);
    expect(t.host.querySelector('.room-side video.screen')).not.toBeNull();
    expect(t.host.querySelectorAll('.side-faces .room-face')).toHaveLength(2);
    expect([...t.host.querySelectorAll('.side-panel [data-room]')].map((b) => b.getAttribute('data-room'))).toEqual(['minimise', 'mute', 'turn', 'hang']);
    await t.press('mute');
    expect(t.track.enabled).toBe(false);
    await t.press('hang');
    expect(t.api.leaveRoom).toHaveBeenCalledWith(KITCHEN.id);
    expect(t.host.querySelector('.room-side')).toBeNull();
  });

  it('THR-27: with nothing shared, held sideways is the room as ever', async () => {
    const t = setup({ phone: true });
    await t.join();
    t.hold(true);
    expect(t.host.querySelector('.room-side')).toBeNull();
    expect(there(t, 'turn')).toBe(false);
  });

  it('THR-27: the turn button turns the phone each way', async () => {
    const t = await watching();
    await t.press('turn');
    expect(t.turn.lock).toHaveBeenLastCalledWith('landscape');
    t.hold(true);
    await t.press('turn');
    expect(t.turn.lock).toHaveBeenLastCalledWith('portrait');
  });

  it('THR-27: the turn is let go when the shared screen goes, and when minimised', async () => {
    const t = await watching();
    await t.press('turn');
    await theirs(t, false);
    expect(t.turn.unlock).toHaveBeenCalledTimes(1);
    await theirs(t, true);
    await t.press('turn');
    await t.press('minimise');
    expect(t.turn.unlock).toHaveBeenCalledTimes(2);
  });

  it('THR-27: no turn button where the browser cannot lock a direction, nor on a computer', async () => {
    const t = await watching({ turner: false });
    expect(there(t, 'turn')).toBe(false);
    t.hold(true);
    expect(there(t, 'turn')).toBe(false);
    const computer = setup();
    await computer.join();
    await theirs(computer, true);
    expect(there(computer, 'turn')).toBe(false);
  });

  it('THR-28: the phone stays awake while a screen is shared, and only then', async () => {
    const t = await watching();
    expect(t.awake).toHaveBeenLastCalledWith(true);
    await t.press('minimise');
    expect(t.awake).toHaveBeenLastCalledWith(true);
    await theirs(t, false);
    expect(t.awake).toHaveBeenLastCalledWith(false);
    await theirs(t, true);
    await t.press('open');
    await t.press('hang');
    expect(t.awake).toHaveBeenLastCalledWith(false);
  });
});
