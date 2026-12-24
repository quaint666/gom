import { describe, expect, it, vi } from 'vitest';
import { NOTE_MS } from '../Scripts/calls/call.js';
import { createApi } from '../Scripts/api.js';
import { CHAT, ID, info, ringingOut, servers, setup } from './call-setup.js';
import { fail, flush, ok } from './helpers.js';

/** A call that meets a restarted server, a lost reply or a crossing call, and notes that have had their time. */
type T = ReturnType<typeof setup>;
const api = () => ({ callServers: vi.fn(async () => ok({ ...servers, video: true })) });
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

async function answered(t: T) {
  await ringingOut(t);
  t.calls.frame({ kind: 'accepted', id: ID, c: CHAT, sdp: 'v=0 their answer' });
  await settle();
  t.peers[0]!.state('connected');
  await settle();
}

/** Presses "call" and lets the offer go. */
async function call(t: T) {
  const started = t.calls.start(CHAT, { name: 'Mẹ' });
  await settle();
  t.peers[0]!.gatherNow();
  await started;
  await settle();
}

describe('calls: after the server restarts', () => {
  // no requirement: CAL-12 names only the shared screen as claimed again; the camera needs the same
  it('says your camera is on again, which the server forgot', async () => {
    const t = setup({ api: { ...api(), getCall: vi.fn(async () => ok(info({ state: 'active' }))) } });
    await answered(t);
    t.host.querySelector<HTMLButtonElement>('[data-call="camera"]')!.click();
    await settle();
    expect(t.api.callCamera).toHaveBeenCalledTimes(1);
    t.calls.resync();
    await settle();
    expect(t.api.callCamera).toHaveBeenCalledTimes(2);
    expect(t.api.callCamera).toHaveBeenLastCalledWith(ID, true);
  });
});

describe('calls: two people calling each other at once', () => {
  // no requirement: CAL-3 gives the second the first call's id; no line says what the page does with it
  it('shows the other call as ringing here, ready to answer', async () => {
    const t = setup({ api: {
      startCall: vi.fn(async () => ({ ...fail('call_waiting', 409), id: ID })),
      getCall: vi.fn(async () => ok(info({ callerId: 'u-mom', caller: { id: 'u-mom', displayName: 'Mẹ' } }))),
    } });
    await call(t);
    expect(t.host.querySelector('[data-call="answer"]')).not.toBeNull();
    expect(t.api.getCall).toHaveBeenCalledWith(ID);
    expect(t.deps.ring.incoming).toHaveBeenCalled();
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('reads the other call\'s id from the refusal', async () => {
    const real = createApi(async () => new Response(JSON.stringify({ error: 'call_waiting', id: ID }), { status: 409 }));
    expect(await real.startCall(CHAT, 'client', 'v=0', false)).toEqual({ ok: false, status: 409, error: 'call_waiting', id: ID });
  });
});

describe('calls: a reply lost on the way', () => {
  // no requirement: the server keeps one call per start (CAL-28); no line says the page asks again
  it('starts the same call once more', async () => {
    const startCall = vi.fn().mockResolvedValueOnce(fail('network', 0)).mockResolvedValue(ok(info()));
    const t = setup({ api: { startCall } });
    await call(t);
    expect(startCall).toHaveBeenCalledTimes(2);
    expect(startCall.mock.calls[1]).toEqual(startCall.mock.calls[0]);
    expect(t.deps.ring.outgoing).toHaveBeenCalled();
  });

  // no requirement: no line says what a page does when its answer may not have arrived
  it('hangs up when the reply to an answer is lost, so the caller is not left connecting to nobody', async () => {
    const t = setup({ api: { getCall: vi.fn(async () => ok(info({ offer: 'v=0 their offer' }))), acceptCall: vi.fn(async () => fail('network', 0)) } });
    t.calls.frame({ kind: 'incoming', id: ID, c: CHAT, from: { id: 'u-mom', displayName: 'Mẹ' }, video: false });
    await t.press('answer');
    t.peers[0]!.gatherNow();
    await settle();
    expect(t.api.hangUp).toHaveBeenCalledWith(ID);
  });
});

describe('calls: a note about what did not work', () => {
  it('CAL-14: the camera that could not be had is said for 8 seconds, then goes', async () => {
    const t = setup({ api: api(), camera: async () => { throw new Error('refused'); } });
    await answered(t);
    t.host.querySelector<HTMLButtonElement>('[data-call="camera"]')!.click();
    await settle();
    expect(t.host.querySelector('.call-note[role="alert"]')).not.toBeNull();
    await t.pass(NOTE_MS);
    expect(t.host.querySelector('.call-note[role="alert"]')).toBeNull();
  });
});

describe('calls: offer numbers after the server restarts', () => {
  // no requirement: the server counts mid-call offers in memory, from 1 again after a restart
  it('takes a new offer numbered lower than the last one, once it has asked what it missed', async () => {
    const t = setup({ api: {
      getCall: vi.fn(async () => ok(info({ state: 'active', offer: 'v=0 their offer' }))),
    } });
    t.calls.frame({ kind: 'incoming', id: ID, c: CHAT, from: { id: 'u-mom', displayName: 'Mẹ' }, video: false });
    await t.press('answer');
    t.peers[0]!.gatherNow();
    await settle();
    const offer = async (rev: number) => {
      t.calls.frame({ kind: 'sdp', id: ID, c: CHAT, type: 'offer', sdp: `v=0 offer ${rev}`, rev });
      await settle();
      t.peers[0]!.gatherNow();
      await settle();
    };
    await offer(2);
    t.calls.resync();
    await settle();
    await offer(1);
    expect(t.peers[0]!.remote.at(-1)).toEqual({ type: 'offer', sdp: 'v=0 offer 1' });
  });
});
