/** Coming back into keys a device cannot follow, and starting them again (docs/encryption.md §4). */
import { describe, expect, it, vi } from 'vitest';
import { syncChat } from '../Scripts/e2e/chat.js';
import type { GroupSync } from '../Scripts/e2e/group.js';
import { encodeList, type Entry, type MemberList } from '../Scripts/e2e/list.js';
import * as mls from '../Scripts/e2e/mls.js';
import { restartDirect } from '../Scripts/e2e/restart.js';
import { listOf } from '../Scripts/e2e/rules.js';
import { toBase64 } from '../Scripts/keys/crypto.js';
import { CHAT, device, Server, type Device } from './e2e-harness.js';
import { ALICE, BOB, CAROL, DAN, Group } from './e2e-group-harness.js';

// Real keys: slow on a busy machine, which is no fault of theirs.
vi.setConfig({ testTimeout: 60_000 });

type Member = Awaited<ReturnType<Group['device']>>;
type Ready = Extract<GroupSync, { state: 'ready' }>;

async function ready(d: Member): Promise<Ready> {
  const out = await d.sync();
  expect(out.state).toBe('ready');
  return out as Ready;
}
async function agree(...devices: Member[]): Promise<Ready> {
  const first = await ready(devices[0]!);
  for (const other of devices.slice(1)) expect(toBase64((await ready(other)).key)).toBe(toBase64(first.key));
  return first;
}
const listIn = (d: Member) => listOf(mls.loadState(d.held.states.get(CHAT)!).groupContext.extensions);
const junk = toBase64(new Uint8Array(40));

/** Alice and Bob with a device each, both in the group's keys. */
async function two() {
  const group = new Group();
  const [a, b] = [await group.device(group.person(ALICE)), await group.device(group.person(BOB))];
  await agree(a, b);
  return { group, a, b };
}

/** A step of Alice's that the server takes, then spoiled: what it says, or also what one joins by. */
async function spoiled(group: Group, a: Member, all = false) {
  group.stale = true;
  await ready(a);
  group.stale = false;
  group.steps.at(-1)!.commit = junk;
  if (all) group.chat!.groupInfo = junk;
}

describe('a group’s keys a device cannot follow', () => {
  it('E2E-89: a step it cannot take: it joins again in its own place, under the same numbers', async () => {
    const { group, a, b } = await two();
    const places = group.chat!.devices.slice().sort();
    await spoiled(group, a);
    const spoiledAt = group.chat!.number;

    expect((await ready(b)).number).toBe(spoiledAt + 1);
    expect(group.chat!.devices.slice().sort()).toEqual(places);
    await agree(a, b);
  });

  it('E2E-89: where joining again fails it is offered a new start, which the others take; numbers carry on', async () => {
    const { group, a, b } = await two();
    const earlier = new Map(b.held.keys);
    await spoiled(group, a, true);
    const at = group.chat!.number;
    expect(await b.sync()).toEqual({ state: 'refused', changed: [], again: 'listed' });

    await b.restart();
    expect(group.steps.at(-1)).toMatchObject({ number: at + 1, restart: true, commit: null, people: [ALICE, BOB] });
    const now = await agree(b, a);
    expect(now.number).toBe(at + 2);
    expect([...listIn(a).people].map(([id, e]) => [id, e.first])).toEqual([[ALICE, 1], [BOB, 1]]);
    for (const [number, key] of earlier) expect(b.held.keys.get(number)).toBe(key);
  });

  it('E2E-89: a second new start, from a device that did not see the first, is not sent', async () => {
    const { group, a, b } = await two();
    await spoiled(group, a, true);
    await b.restart();
    await ready(b);
    const steps = group.steps.length;
    await ready(a);
    expect(group.steps).toHaveLength(steps);
  });

  /**
   * A server that takes a new start whatever it holds: a group of `maker`'s device under `list`, said to be the step after the
   * newest, with the server counting from what the group itself says.
   */
  async function forge(group: Group, maker: Member, list: MemberList) {
    const at = group.chat!.number + 1;
    const next = await mls.create(maker.self, CHAT, () => true, encodeList(list));
    group.chat = { ...group.chat!, number: mls.keyNumber(next), groupInfo: toBase64(await mls.groupInfo(next)), devices: [maker.id], people: [...list.people.keys()] };
    group.steps.push({
      number: at, by: maker.id, suite: mls.SUITE, commit: null, restart: true, groupInfo: group.chat.groupInfo, devices: [maker.id], people: [...list.people.keys()],
    });
  }
  async function refuses(d: Member) {
    const held = d.held.states.get(CHAT);
    expect((await d.sync()).state).toBe('refused');
    expect(d.held.states.get(CHAT)).toBe(held);
  }

  it.each([
    ['lists anyone new', (p: Map<string, Entry>) => { p.set(CAROL, { key: null, first: 3 }); }, 0],
    ['changes what a person may read', (p: Map<string, Entry>) => { p.set(BOB, { ...p.get(BOB)!, first: 0 }); }, 0],
    ['goes back below a number it held', () => undefined, -1],
  ])('E2E-89: a new start that %s is not taken', async (_what, change, back) => {
    const { group, a, b } = await two();
    group.person(CAROL);
    const people = new Map(listIn(b).people);
    change(people);
    await forge(group, b, { base: group.chat!.number + back, people });
    await refuses(a);
  });

  it('E2E-89: a new start by someone it did not have listed is not taken', async () => {
    const { group, a } = await two();
    const carol = group.person(CAROL);
    const c = await group.device(carol);
    const number = group.chat!.number;
    // As though she had been let in after the start she makes herself.
    await forge(group, c, { base: number, people: new Map([...listIn(a).people, [CAROL, { key: carol.accountKey, first: number + 2 }]]) });
    await refuses(a);
  });

  it('E2E-89: someone who only waits is not offered a new start while anyone listed is a member', async () => {
    const { group } = await two();
    const c = await group.device(group.person(CAROL));
    expect(await c.sync()).toEqual({ state: 'waiting', why: 'unlisted' });
    const steps = group.steps.length;
    await c.restart();
    expect(group.steps).toHaveLength(steps);
  });

  it('E2E-89, E2E-100: one listed member still there is enough: whoever waits is offered nothing, and sends nothing', async () => {
    const { group, b } = await two();
    const c = await group.device(group.person(CAROL));
    group.leave(ALICE);
    expect(await c.sync()).toEqual({ state: 'waiting', why: 'unlisted' });
    const steps = group.steps.length;
    await c.restart();
    expect(group.steps).toHaveLength(steps);
    // The listed one can still let them in.
    expect((await b.sync()).state).toBe('ready');
  });

  it('E2E-45: no new start is made while a verified person’s changed key waits, in a group or a one-to-one chat', async () => {
    const { group, a } = await two();
    await spoiled(group, a, true);
    a.held.pins.set(BOB, { ...a.held.pins.get(BOB)!, verified: true });
    group.person(BOB);
    const steps = group.steps.length;
    await a.restart();
    expect(group.steps).toHaveLength(steps);

    const server = new Server();
    const [one, other] = [device(server, server.person(ALICE)), device(server, server.person(BOB))];
    for (const d of [one, other, one]) await d.sync();
    one.held.pins.set(BOB, { ...one.held.pins.get(BOB)!, verified: true });
    server.person(BOB);
    const taken = server.steps.length;
    await restartDirect({ ...one.deps, server }, CHAT);
    expect(server.steps).toHaveLength(taken);
  });

  it('E2E-89: keys still at their first number can be started again, and the numbers carry on from it', async () => {
    const group = new Group();
    const a = await group.device(group.person(ALICE));
    await ready(a);
    expect(group.chat!.number).toBe(1);
    await a.restart();
    expect(group.chat!.number).toBe(2);
  });

  it('E2E-89: a chat that has no keys yet has none to start again', async () => {
    const group = new Group();
    const a = await group.device(group.person(ALICE));
    await a.restart();
    expect(group.steps).toEqual([]);
    const server = new Server();
    const one = device(server, server.person(ALICE));
    server.person(BOB);
    await restartDirect({ ...one.deps, server }, CHAT);
    expect(server.steps).toEqual([]);
  });

  it('E2E-89: with nobody listed left, one who waits starts the keys again from the server’s members, and others take it', async () => {
    const { group, a } = await two();
    const [c, d] = [await group.device(group.person(CAROL)), await group.device(group.person(DAN))];
    group.leave(ALICE);
    group.leave(BOB);
    expect(await c.sync()).toEqual({ state: 'waiting', why: 'unlisted', again: 'trusting' });
    const number = group.chat!.number;

    await c.restart();
    const now = await agree(c, d);
    expect([...now.list.people.keys()]).toEqual([CAROL, DAN]);
    expect([...now.list.people.values()].map((e) => e.first)).toEqual([number + 1, number + 1]);
    expect(a.held.states.get(CHAT)).toBeDefined();
  });

  it('E2E-89: whom a new start leaves out is named, on the device that made it and on those that take it', async () => {
    const group = new Group();
    const [a, b] = [await group.device(group.person(ALICE)), await group.device(group.person(BOB))];
    group.person(CAROL);
    await agree(a, b);
    await spoiled(group, a, true);
    // Carol's account is one the list no longer names when the keys start again, though she is a member.
    const held = mls.loadState(b.held.states.get(CHAT)!);
    const without = await mls.step(held, [], [], () => true, encodeList({ base: 0, people: new Map([...listIn(b).people].filter(([id]) => id !== CAROL)) }));
    b.held.states.set(CHAT, mls.saveState(without.state));
    await b.restart();
    expect(b.notes.at(-1)).toMatchObject({ by: BOB, left: [] });
    await ready(a);
    expect(a.notes.at(-1)).toMatchObject({ by: BOB, left: [CAROL] });
  });
});

/** As the real server answers: with the welcome of the step that added the reading device. */
const reading = (server: Server, d: Device) => ({
  ...d.deps, server: { read: (chat: string, after: number) => server.read(chat, after, d.self.deviceId), step: server.step.bind(server) },
});

describe('a one-to-one chat’s keys a device cannot follow', () => {
  async function pair() {
    const server = new Server();
    const [a, b] = [device(server, server.person(ALICE)), device(server, server.person(BOB))];
    await a.sync();
    await b.sync();
    await a.sync();
    return { server, a, b };
  }
  const state = (d: Device) => mls.loadState(d.held.states.get(CHAT)!);
  const restart = (server: Server, d: Device) => restartDirect(reading(server, d), CHAT);
  const sync = (server: Server, d: Device) => syncChat(reading(server, d), CHAT);

  it('E2E-89: either of its two starts them again after a step nobody can take, and the numbers carry on', async () => {
    const { server, a, b } = await pair();
    server.steps.push({ ...server.steps.at(-1)!, number: server.steps.length + 1, commit: junk });
    server.groupInfo = junk;
    expect((await sync(server, a)).state).toBe('refused');

    await restart(server, a);
    expect(mls.keyNumber(state(a))).toBe(4);
    await sync(server, a);
    const other = await sync(server, b), one = await sync(server, a);
    expect(one.state === 'ready' && other.state === 'ready' && toBase64(one.key) === toBase64(other.key)).toBe(true);
    expect(listOf(state(b).groupContext.extensions)).toEqual({ base: 2 + 1, people: new Map() });
  });

  it('E2E-89: a new start that would go back below a number it held is not taken', async () => {
    const { server, a, b } = await pair();
    const next = await mls.create(a.self, CHAT, () => true, encodeList({ base: 1, people: new Map() }));
    server.steps.push({ suite: mls.SUITE, commit: null, restart: true, number: 3, groupInfo: toBase64(await mls.groupInfo(next)), devices: [a.self.deviceId] });
    server.groupInfo = toBase64(await mls.groupInfo(next));
    server.restarts.push({ number: 3, device: a.self.deviceId });
    const held = b.held.states.get(CHAT);
    expect((await sync(server, b)).state).toBe('refused');
    expect(b.held.states.get(CHAT)).toBe(held);
  });
});
