import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONNECT_MS, ENDED_MS, GATHER_MS, GIVE_UP_MS, RECONNECT_AFTER_MS, RECONNECT_EVERY_MS, RENEW_BEFORE_S } from '../Scripts/calls/call.js';
import { fail, flush, ok } from './helpers.js';

import { CHAT, ID, servers, info, setup, ringingOut } from './call-setup.js';

beforeEach(() => { document.title = 'Gom'; });

describe('calls: calling a friend', () => {
  it('CAL-1: takes the microphone, asks for the servers, sends the offer with every address, and rings', async () => {
    const t = setup();
    await ringingOut(t);
    expect(t.api.callServers).toHaveBeenCalledWith({ conversationId: CHAT });
    expect(t.peers[0]!.config.iceServers).toEqual(servers.iceServers);
    expect(t.peers[0]!.tracks).toHaveLength(1);
    expect(t.api.startCall).toHaveBeenCalledWith(CHAT, 'client-1', 'v=0 offer+addresses', false);
    expect(t.text()).toContain('Mẹ');
    expect(t.text()).toContain('Đang đổ chuông…');
    expect(t.deps.ring.outgoing).toHaveBeenCalled();
    expect(t.deps.guardLeaving).toHaveBeenLastCalledWith(true);
    expect(t.calls.busy()).toBe(true);
  });

  it('CAL-6: sends the offer with what it has after 3 s when the addresses are slow', async () => {
    const t = setup();
    void t.calls.start(CHAT, { name: 'Mẹ' });
    await flush(); await flush();
    await t.pass(GATHER_MS - 1);
    expect(t.api.startCall).not.toHaveBeenCalled();
    await t.pass(1);
    expect(t.api.startCall).toHaveBeenCalledTimes(1);
  });

  it('CAL-7: connects when answered, counts the time, and says how long it lasted when hung up', async () => {
    const t = setup();
    await ringingOut(t);
    t.calls.frame({ kind: 'accepted', id: ID, c: CHAT, sdp: 'v=0 their answer' });
    await flush();
    expect(t.peers[0]!.remote).toEqual([{ type: 'answer', sdp: 'v=0 their answer' }]);
    expect(t.deps.ring.stop).toHaveBeenCalled();
    expect(t.text()).toContain('Đang kết nối…');
    t.peers[0]!.state('connected');
    await t.pass(65_000);
    expect(t.host.querySelector('[data-call-state]')!.textContent).toBe('1:05');
    await t.press('hang');
    expect(t.api.hangUp).toHaveBeenCalledWith(ID);
    expect(t.text()).toContain('Cuộc gọi đã kết thúc · 1:05');
    expect(t.peers[0]!.closed).toBe(true);
    expect(t.track.stopped).toBe(true);
    expect(t.calls.busy()).toBe(false);
    await t.pass(ENDED_MS);
    expect(t.host.textContent).toBe('');
  });

  it('CAL-4: says "still here" every aliveSeconds while the call is on', async () => {
    const t = setup();
    await ringingOut(t);
    await t.pass(30_000);
    await t.pass(30_000);
    expect(t.api.callAlive).toHaveBeenCalledTimes(2);
    expect(t.api.callAlive).toHaveBeenCalledWith(ID);
  });

  it('CAL-4: stops saying "still here" once the call is over', async () => {
    const t = setup();
    await ringingOut(t);
    await t.pass(30_000);
    await t.press('hang');
    await t.pass(90_000);
    expect(t.api.callAlive).toHaveBeenCalledTimes(1);
  });

  it.each([['missed', 'Không trả lời'], ['declined', 'Cuộc gọi bị từ chối'], ['busy', 'Máy bận'], ['failed', 'Không kết nối được']])(
    'CAL-7: says why a call that never connected ended (%s)', async (outcome, words) => {
      const t = setup();
      await ringingOut(t);
      t.calls.frame({ kind: 'ended', id: ID, c: CHAT, outcome });
      await flush();
      expect(t.text()).toContain(words);
      expect(t.deps.ring.stop).toHaveBeenCalled();
    });

  it('CAL-3: a friend already in a call is "busy" at once', async () => {
    const t = setup({ api: { startCall: vi.fn(async () => ok(info({ state: 'ended', outcome: 'busy' }))) } });
    await ringingOut(t);
    expect(t.text()).toContain('Máy bận');
    expect(t.deps.ring.outgoing).not.toHaveBeenCalled();
  });

  it('CAL-34: a decline that arrives before the call has its id still ends it', async () => {
    let answer!: (v: unknown) => void;
    const t = setup({ api: { startCall: vi.fn(() => new Promise((resolve) => { answer = resolve; })) } });
    const started = t.calls.start(CHAT, { name: 'Mẹ' });
    await flush(); await flush();
    t.peers[0]!.gatherNow();
    await flush();
    t.calls.frame({ kind: 'ended', id: ID, c: CHAT, outcome: 'declined' });
    answer(ok(info()));
    await started;
    expect(t.text()).toContain('Cuộc gọi bị từ chối');
  });

  it('CAL-34: hung up before the server answered: the call is hung up as soon as it has an id', async () => {
    let answer!: (v: unknown) => void;
    const t = setup({ api: { startCall: vi.fn(() => new Promise((resolve) => { answer = resolve; })) } });
    const started = t.calls.start(CHAT, { name: 'Mẹ' });
    await flush(); await flush();
    t.peers[0]!.gatherNow();
    await flush();
    await t.press('hang');
    answer(ok(info()));
    await started;
    expect(t.api.hangUp).toHaveBeenCalledWith(ID);
  });

  it('CAL-31: mute pressed before the connection exists still silences the microphone', async () => {
    let answer!: (v: unknown) => void;
    const t = setup({ api: { callServers: vi.fn(() => new Promise((resolve) => { answer = resolve; })) } });
    const started = t.calls.start(CHAT, { name: 'Mẹ' });
    await flush(); await flush();
    await t.press('mute');
    answer(ok(servers));
    await flush(); await flush();
    t.peers[0]!.gatherNow();
    await started;
    expect(t.host.querySelector('[data-call="mute"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(t.track.enabled).toBe(false);
  });

  it('CAL-25: a refused microphone says how to allow it, calls nobody, and stays until closed', async () => {
    const t = setup({ mic: async () => { throw new DOMException('no', 'NotAllowedError'); } });
    await t.calls.start(CHAT, { name: 'Mẹ' });
    expect(t.text()).toContain('Gom cần micro để gọi');
    expect(t.api.callServers).not.toHaveBeenCalled();
    await t.pass(60_000);
    expect(t.text()).toContain('Gom cần micro để gọi');
    await t.press('close');
    expect(t.host.textContent).toBe('');
  });

  it('UX-4: a friend with no page open is said in words, and the microphone is let go', async () => {
    const t = setup({ api: { callServers: vi.fn(async () => fail('cannot_take_calls', 409)) } });
    await t.calls.start(CHAT, { name: 'Mẹ' });
    expect(t.text()).toContain('Người này đang không mở Gom');
    expect(t.track.stopped).toBe(true);
    expect(t.api.startCall).not.toHaveBeenCalled();
  });

  it('CAL-31: mute turns the microphone off and says so on the button', async () => {
    const t = setup();
    await ringingOut(t);
    await t.press('mute');
    expect(t.track.enabled).toBe(false);
    expect(t.host.querySelector('[data-call="mute"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(t.host.querySelector('[data-call="mute"]')!.textContent).toContain('Tắt mic');
    await t.press('mute');
    expect(t.track.enabled).toBe(true);
  });

  it('CAL-13: has no speaker button on the web, and asks a phone to keep Gom on screen', async () => {
    const t = setup({ phone: true });
    await ringingOut(t);
    expect(t.host.querySelectorAll('.call-ctl button')).toHaveLength(2);
    expect(t.text()).toContain('Giữ Gom trên màn hình trong lúc gọi.');
  });

  it('CAL-9: a page closing during a call hangs up on its way out', async () => {
    const t = setup();
    await ringingOut(t);
    t.calls.leaving();
    expect(t.api.hangUp).toHaveBeenCalledWith(ID, true);
  });

  it('CAL-6: a lost connection ends the call', async () => {
    const t = setup();
    await ringingOut(t);
    t.calls.frame({ kind: 'accepted', id: ID, c: CHAT, sdp: 'v=0 a' });
    await flush();
    t.peers[0]!.state('failed');
    await flush();
    expect(t.api.hangUp).toHaveBeenCalledWith(ID);
    expect(t.text()).toContain('Không kết nối được');
  });

  it('CAL-6: answered but never connected: gives up after 30 s instead of "connecting" for ever', async () => {
    const t = setup();
    await ringingOut(t);
    t.calls.frame({ kind: 'accepted', id: ID, c: CHAT, sdp: 'v=0 a' });
    await flush();
    t.peers[0]!.state('checking');
    await t.pass(CONNECT_MS - 1000);
    expect(t.text()).toContain('Đang kết nối…');
    expect(t.api.hangUp).not.toHaveBeenCalled();
    await t.pass(1000);
    expect(t.api.hangUp).toHaveBeenCalledWith(ID);
    expect(t.text()).toContain('Không kết nối được');
    expect(t.peers[0]!.closed).toBe(true);
    expect(t.calls.busy()).toBe(false);
  });

  it('CAL-6: a call that connects in time is not given up later', async () => {
    const t = setup();
    await ringingOut(t);
    t.calls.frame({ kind: 'accepted', id: ID, c: CHAT, sdp: 'v=0 a' });
    await flush();
    t.peers[0]!.state('connected');
    await t.pass(CONNECT_MS * 2);
    expect(t.api.hangUp).not.toHaveBeenCalled();
    expect(t.host.querySelector('[data-call-state]')!.textContent).toBe('1:00');
  });
});

describe('calls: a call coming in', () => {
  const incoming = { kind: 'incoming' as const, id: ID, c: CHAT, from: { id: 'u-mom', displayName: 'Mẹ' }, video: false };

  it('CAL-2: rings, with the caller in the tab title, and Decline and Answer', async () => {
    const t = setup();
    t.calls.frame(incoming);
    expect(t.deps.ring.incoming).toHaveBeenCalled();
    expect(t.deps.title).toHaveBeenCalledWith('📞 Mẹ đang gọi');
    expect([...t.host.querySelectorAll('.call-ctl button')].map((b) => b.textContent?.trim())).toEqual(['Từ chối', 'Trả lời']);
    expect(document.activeElement?.getAttribute('data-call')).toBe('answer');
    expect(t.calls.busy()).toBe(true);
    // a page closing while it only rings does not hang up: it rings on the person's other pages
    t.calls.leaving();
    expect(t.api.hangUp).not.toHaveBeenCalled();
  });

  it('CAL-28: declining tells the server and quiets the page', async () => {
    const t = setup();
    t.calls.frame(incoming);
    await t.press('hang');
    expect(t.api.declineCall).toHaveBeenCalledWith(ID);
    expect(t.deps.ring.stop).toHaveBeenCalled();
    expect(t.deps.title).toHaveBeenLastCalledWith(null);
    expect(t.host.textContent).toBe('');
  });

  it('CAL-2: answering fetches the offer, answers it with every address, and connects', async () => {
    const t = setup();
    t.calls.frame(incoming);
    await t.press('answer');
    await flush();
    expect(t.api.callServers).toHaveBeenCalledWith({ callId: ID });
    expect(t.peers[0]!.remote).toEqual([{ type: 'offer', sdp: 'v=0 their offer' }]);
    t.peers[0]!.gatherNow();
    await flush(); await flush();
    expect(t.api.acceptCall).toHaveBeenCalledWith(ID, 'v=0 answer+addresses');
    t.peers[0]!.state('connected');
    await flush();
    expect(t.host.querySelector('[data-call-state]')!.textContent).toBe('0:00');
    expect(t.deps.title).toHaveBeenLastCalledWith(null);
  });

  it('CAL-6: answered here but never connected: gives up after 30 s', async () => {
    const t = setup();
    t.calls.frame(incoming);
    await t.press('answer');
    await flush();
    t.peers[0]!.gatherNow();
    await flush(); await flush();
    expect(t.api.acceptCall).toHaveBeenCalled();
    await t.pass(CONNECT_MS - 1000);
    expect(t.api.hangUp).not.toHaveBeenCalled();
    await t.pass(1000);
    expect(t.api.hangUp).toHaveBeenCalledWith(ID);
    expect(t.text()).toContain('Không kết nối được');
  });

  it('CAL-2: answered first on another device: says so', async () => {
    const t = setup({ api: { acceptCall: vi.fn(async () => fail('call_answered', 409)) } });
    t.calls.frame(incoming);
    await t.press('answer');
    await flush();
    t.peers[0]!.gatherNow();
    await flush(); await flush();
    expect(t.text()).toContain('Đã trả lời trên thiết bị khác');
  });

  it('CAL-2: stops ringing when answered elsewhere or when the caller gives up', async () => {
    for (const f of [{ kind: 'answered_elsewhere' as const, id: ID, c: CHAT }, { kind: 'ended' as const, id: ID, c: CHAT, outcome: 'missed' }]) {
      const t = setup();
      t.calls.frame(incoming);
      t.calls.frame(f);
      expect(t.deps.ring.stop).toHaveBeenCalled();
      expect(t.host.textContent).toBe('');
      expect(t.calls.busy()).toBe(false);
    }
  });

  it('CAL-3: a second call while one is on is left to the server ("busy")', async () => {
    const t = setup();
    await ringingOut(t);
    t.calls.frame({ ...incoming, id: 'call-2' });
    expect(t.deps.ring.incoming).not.toHaveBeenCalled();
    expect(t.text()).toContain('Đang đổ chuông…');
  });

  it('CAL-36: rings for a new call while the screen of a failed one is still up', async () => {
    const t = setup({ mic: async () => { throw new DOMException('no', 'NotAllowedError'); } });
    await t.calls.start(CHAT, { name: 'Mẹ' });
    expect(t.text()).toContain('Gom cần micro để gọi');
    t.calls.frame(incoming);
    expect(t.deps.ring.incoming).toHaveBeenCalled();
    expect(t.text()).not.toContain('Gom cần micro để gọi');
    expect(t.host.querySelector('[data-call="answer"]')).not.toBeNull();
  });

  it('CAL-34: frames of another call are ignored', async () => {
    const t = setup();
    t.calls.frame(incoming);
    t.calls.frame({ kind: 'ended', id: 'call-other', c: CHAT, outcome: 'missed' });
    expect(t.calls.busy()).toBe(true);
  });
});

/** A call answered and connected, on the caller's side. */
async function talking(t: ReturnType<typeof setup>) {
  await ringingOut(t);
  t.calls.frame({ kind: 'accepted', id: ID, c: CHAT, sdp: 'v=0 their answer' });
  await flush();
  t.peers[0]!.state('connected');
  await flush();
}

describe('calls: the call bar (mockups 34, 35)', () => {
  it('CAL-35: minimises to a bar with the name and time, which brings the call back; its red button ends it', async () => {
    const t = setup();
    await talking(t);
    await t.pass(5000);
    await t.press('minimise');
    expect(t.host.querySelector('.call-screen')).toBeNull();
    const bar = t.host.querySelector('[data-call-bar]')!;
    expect(bar.querySelector('b')!.textContent).toBe('Mẹ');
    expect(bar.querySelector('span')!.textContent).toBe('· 0:05');
    expect(bar.textContent).toContain('Quay lại cuộc gọi');   // and says in words what a tap does
    expect(document.activeElement?.getAttribute('data-call')).toBe('open');
    await t.pass(1000);
    expect(bar.textContent).toContain('0:06');   // the time goes on in the bar
    expect(bar.querySelectorAll('button')).toHaveLength(1);   // one tap target: no mute or end button of its own
    expect(bar.querySelector('[data-call="bar-hang"]')).toBeNull();
    await t.press('open');
    expect(t.host.querySelector('.call-screen')).not.toBeNull();
    await t.press('hang');
    expect(t.api.hangUp).toHaveBeenCalledWith(ID);
    expect(t.text()).toContain('Cuộc gọi đã kết thúc · 0:06');   // the ending is shown full size
  });

  it('CAL-35: shows a crossed mic in the bar when muted, and can minimise while it rings, but not a call coming in', async () => {
    const t = setup();
    await ringingOut(t);
    await t.press('mute');
    await t.press('minimise');
    expect(t.text()).toContain('Đang đổ chuông…');
    expect(t.host.querySelectorAll('[data-call="open"] svg')).toHaveLength(2);   // the handset and the crossed mic
    const u = setup();
    u.calls.frame({ kind: 'incoming', id: ID, c: CHAT, from: { id: 'u-mom', displayName: 'Mẹ' }, video: false });
    expect(u.host.querySelector('[data-call="minimise"]')).toBeNull();
  });
});

describe('calls: a browser that does not ring (Settings › Thông báo)', () => {
  it('SET-9: neither rings nor shows a call coming in, but still makes its own calls', async () => {
    const t = setup({ takesCalls: false });
    t.calls.frame({ kind: 'incoming', id: ID, c: CHAT, from: { id: 'u-mom', displayName: 'Mẹ' }, video: false });
    expect(t.deps.ring.incoming).not.toHaveBeenCalled();
    expect(t.host.querySelector('[data-call="answer"]')).toBeNull();
    expect(t.calls.busy()).toBe(false);
    await ringingOut(t);
    expect(t.text()).toContain('Đang đổ chuông…');
  });
});

describe('calls: a network change', () => {
  it('CAL-6: the caller restarts the connection after 2 s down, sends the new offer, takes the answer, and carries on', async () => {
    const t = setup();
    await talking(t);
    const pc = t.peers[0]!;
    pc.state('disconnected');
    await flush();
    expect(t.text()).toContain('Đang kết nối lại…');
    expect(t.text()).toContain('Mạng vừa đổi');
    await t.pass(RECONNECT_AFTER_MS - 1);
    expect(pc.restarts).toBe(0);
    await t.pass(1);
    expect(pc.restarts).toBe(1);
    expect(pc.offers.at(-1)).toEqual({ iceRestart: true });
    pc.gatherNow();
    await flush(); await flush();
    expect(t.api.callSdp).toHaveBeenCalledWith(ID, 'offer', 'v=0 offer again+addresses');
    t.calls.frame({ kind: 'sdp', id: ID, c: CHAT, type: 'answer', sdp: 'v=0 new answer', rev: 1 });
    await flush();
    expect(pc.remote.at(-1)).toEqual({ type: 'answer', sdp: 'v=0 new answer' });
    pc.state('connected');
    await flush();
    expect(t.text()).not.toContain('Đang kết nối lại…');
  });

  const offersSent = (t: ReturnType<typeof setup>) => t.api.callSdp.mock.calls.filter((c) => c[1] === 'offer').length;
  /** One check of the connection while it is down: the restart it may begin, gathered and sent. */
  const check = async (t: ReturnType<typeof setup>, ms: number) => { await t.pass(ms); t.peers[0]!.gatherNow(); await flush(); await flush(); };

  it('CAL-14: makes the offer again at the next check when it could not be sent, as with the network still away', async () => {
    const t = setup();
    await talking(t);
    t.api.callSdp.mockResolvedValueOnce({ ok: false, status: 0, error: 'network' });
    t.peers[0]!.state('disconnected');
    await check(t, RECONNECT_AFTER_MS);
    expect(offersSent(t)).toBe(1);
    await check(t, RECONNECT_EVERY_MS);
    expect(offersSent(t)).toBe(2);
    expect(t.peers[0]!.restarts).toBe(2);
  });

  it('CAL-14: still sends an offer that never left once its own side is connected again: the other side may not be', async () => {
    const t = setup();
    await talking(t);
    t.api.callSdp.mockResolvedValueOnce({ ok: false, status: 0, error: 'network' });
    t.peers[0]!.state('disconnected');
    await check(t, RECONNECT_AFTER_MS);
    t.peers[0]!.state('connected');
    await check(t, RECONNECT_EVERY_MS);
    expect(offersSent(t)).toBe(2);
  });

  it('CAL-14: waits for the answer to an offer that was sent, and makes another when none comes in 15 s', async () => {
    const t = setup();
    await talking(t);
    t.peers[0]!.state('disconnected');
    await check(t, RECONNECT_AFTER_MS);
    await check(t, RECONNECT_EVERY_MS);
    await check(t, RECONNECT_EVERY_MS);
    expect(offersSent(t)).toBe(1);
    await check(t, RECONNECT_EVERY_MS);
    expect(offersSent(t)).toBe(2);
  });

  it('CAL-6: a connection back on its own within 2 s is not restarted', async () => {
    const t = setup();
    await talking(t);
    t.peers[0]!.state('disconnected');
    t.peers[0]!.state('connected');
    await t.pass(10_000);
    expect(t.peers[0]!.restarts).toBe(0);
  });

  it('CAL-6: the person called never restarts, answers the caller\'s new offer, and ignores an older one', async () => {
    const t = setup();
    t.calls.frame({ kind: 'incoming', id: ID, c: CHAT, from: { id: 'u-mom', displayName: 'Mẹ' }, video: false });
    await t.press('answer');
    await flush();
    const pc = t.peers[0]!;
    pc.gatherNow();
    await flush(); await flush();
    pc.state('connected');
    pc.state('disconnected');
    await t.pass(10_000);
    expect(pc.restarts).toBe(0);
    expect(t.text()).toContain('Đang kết nối lại…');
    t.calls.frame({ kind: 'sdp', id: ID, c: CHAT, type: 'offer', sdp: 'v=0 offer again', rev: 2 });
    await flush();
    pc.gatherNow();
    await flush(); await flush();
    expect(pc.remote.at(-1)).toEqual({ type: 'offer', sdp: 'v=0 offer again' });
    expect(t.api.callSdp).toHaveBeenCalledWith(ID, 'answer', 'v=0 answer+addresses');
    t.calls.frame({ kind: 'sdp', id: ID, c: CHAT, type: 'offer', sdp: 'v=0 stale', rev: 1 });
    await flush();
    expect(pc.remote.at(-1)).toEqual({ type: 'offer', sdp: 'v=0 offer again' });
  });

  it('CAL-6: gives up after a minute down', async () => {
    const t = setup();
    await talking(t);
    t.peers[0]!.state('failed');
    await t.pass(GIVE_UP_MS - 1000);
    expect(t.calls.busy()).toBe(true);
    await t.pass(5000);
    expect(t.api.hangUp).toHaveBeenCalledWith(ID);
    expect(t.text()).toContain('Không kết nối được');
  });
});

describe('calls: long calls', () => {
  it('CAL-17: renews the relay login 10 minutes before it runs out, and the caller then restarts so both use the new ones', async () => {
    const t = setup();
    await talking(t);
    const pc = t.peers[0]!;
    const renewAt = (servers.seconds - RENEW_BEFORE_S) * 1000;
    await t.pass(renewAt - 60_000);
    expect(t.api.callServers).toHaveBeenCalledTimes(1);
    await t.pass(60_000);
    expect(t.api.callServers).toHaveBeenLastCalledWith({ callId: ID });
    expect(pc.configs).toEqual([{ iceServers: servers.iceServers }]);
    expect(pc.restarts).toBe(0);
    await t.pass((45 + 15) * 1000);   // after the other side has surely renewed too (it rang at most 45 s)
    expect(pc.restarts).toBe(1);
  }, 20_000);   // three hours of one-second ticks: 2 s alone, more than the usual 5 s when every file runs at once
});

describe('calls: what the desktop app is told, and what it can ask', () => {
  const incoming = { kind: 'incoming' as const, id: ID, c: CHAT, from: { id: 'u-mom', displayName: 'Mẹ' }, video: false };
  const watch = (t: ReturnType<typeof setup>) => {
    const states: unknown[] = [];
    t.calls.onState!((s) => states.push(s));
    return states;
  };

  it('PLT-22: tells that a call rings, with who and whether it is video, and that it is over, each once', async () => {
    const t = setup();
    const states = watch(t);
    t.calls.frame(incoming);
    expect(states).toEqual([{ s: 'incoming', name: 'Mẹ', video: false, muted: false }]);
    t.calls.frame({ kind: 'answered_elsewhere', id: ID, c: CHAT });
    expect(states).toEqual([{ s: 'incoming', name: 'Mẹ', video: false, muted: false }, { s: 'none', name: '', video: false, muted: false }]);
    const v = setup();
    const videoStates = watch(v);
    v.calls.frame({ ...incoming, video: true });
    expect(videoStates).toEqual([{ s: 'incoming', name: 'Mẹ', video: true, muted: false }]);
  });

  it('PLT-22: tells that a call is on from the moment you call, and whether the microphone is off', async () => {
    const t = setup();
    const states = watch(t);
    await ringingOut(t);
    expect(states.at(-1)).toEqual({ s: 'active', name: 'Mẹ', video: false, muted: false });
    await t.press('mute');
    expect(states.at(-1)).toEqual({ s: 'active', name: 'Mẹ', video: false, muted: true });
    await t.press('hang');
    expect(states.at(-1)).toEqual({ s: 'none', name: '', video: false, muted: false });
  });

  it('PLT-22: says nothing of a call that has not changed, however often the screen is drawn again', async () => {
    const t = setup();
    const states = watch(t);
    t.calls.frame(incoming);
    t.calls.turned();
    t.calls.turned();
    t.calls.hidden(true);
    expect(states).toHaveLength(1);
  });

  it('PLT-22: answers a call that rings when asked to, as the Answer button does', async () => {
    const t = setup();
    t.calls.frame(incoming);
    t.calls.answer!();
    await flush();
    expect(t.api.callServers).toHaveBeenCalledWith({ callId: ID });
    expect(t.deps.ring.stop).toHaveBeenCalled();
  });

  it('PLT-22: declines a call that rings when asked to, and does not hang up one that is on', async () => {
    const t = setup();
    t.calls.frame(incoming);
    t.calls.decline!();
    expect(t.api.declineCall).toHaveBeenCalledWith(ID);
    const u = setup();
    await ringingOut(u);
    u.calls.decline!();
    expect(u.api.hangUp).not.toHaveBeenCalled();
    expect(u.api.declineCall).not.toHaveBeenCalled();
  });

  it('PLT-22: mutes and hangs up a call that is on when asked to, and leaves a call that only rings alone', async () => {
    const t = setup();
    await ringingOut(t);
    t.calls.mute!();
    expect(t.track.enabled).toBe(false);
    t.calls.mute!();
    expect(t.track.enabled).toBe(true);
    t.calls.hangUp!();
    expect(t.api.hangUp).toHaveBeenCalledWith(ID);
    const u = setup();
    u.calls.frame(incoming);
    u.calls.mute!();
    u.calls.hangUp!();
    expect(u.api.hangUp).not.toHaveBeenCalled();
    expect(u.api.declineCall).not.toHaveBeenCalled();
  });

  it('PLT-22: does not answer a call that is already on (a late Answer click), and does not mute one that only rings', async () => {
    const t = setup();
    await ringingOut(t);
    const asked = t.api.callServers.mock.calls.length;
    t.calls.answer!();
    await flush();
    expect(t.api.callServers.mock.calls.length).toBe(asked);
    const u = setup();
    const states = watch(u);
    u.calls.frame(incoming);
    u.calls.mute!();
    expect(states).toEqual([{ s: 'incoming', name: 'Mẹ', video: false, muted: false }]);   // the microphone was never on: nothing to turn off
  });

  it('PLT-22: does nothing for a late click when there is no call', () => {
    const t = setup();
    for (const f of [t.calls.answer!, t.calls.decline!, t.calls.mute!, t.calls.hangUp!]) f();
    expect(t.api.hangUp).not.toHaveBeenCalled();
    expect(t.api.declineCall).not.toHaveBeenCalled();
    expect(t.api.callServers).not.toHaveBeenCalled();
  });
});
