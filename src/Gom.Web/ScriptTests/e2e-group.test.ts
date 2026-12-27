import { describe, expect, it, vi } from 'vitest';
import { syncChat } from '../Scripts/e2e/chat.js';
import { syncGroup, type GroupSync } from '../Scripts/e2e/group.js';
import { encodeList } from '../Scripts/e2e/list.js';
import * as mls from '../Scripts/e2e/mls.js';
import { listOf } from '../Scripts/e2e/rules.js';
import { toBase64 } from '../Scripts/keys/crypto.js';
import { CHAT, device, Server } from './e2e-harness.js';
import { ALICE, BOB, CAROL, DAN, Group } from './e2e-group-harness.js';

// Real keys for up to thirty devices: slow on a busy machine, which is no fault of theirs.
vi.setConfig({ testTimeout: 60_000 });

type Ready = Extract<GroupSync, { state: 'ready' }>;
type Member = Awaited<ReturnType<Group['device']>>;

async function ready(device: Member): Promise<Ready> {
  const out = await device.sync();
  expect(out.state).toBe('ready');
  return out as Ready;
}
/** Each catches up and holds the same key under the same number. */
async function agree(...devices: Member[]): Promise<Ready> {
  const first = await ready(devices[0]!);
  for (const other of devices.slice(1)) {
    const theirs = await ready(other);
    expect([theirs.number, toBase64(theirs.key)]).toEqual([first.number, toBase64(first.key)]);
  }
  return first;
}
const inGroup = (device: Member) => mls.members(mls.loadState(device.held.states.get(CHAT)!));
const listIn = (device: Member) => listOf(mls.loadState(device.held.states.get(CHAT)!).groupContext.extensions);
const ids = (device: Member) => inGroup(device).map((m) => m.deviceId).sort();

/** Alice and Bob with a device each, both in the group's keys. */
async function two() {
  const group = new Group();
  const [alice, bob] = [group.person(ALICE), group.person(BOB)];
  const [a, b] = [await group.device(alice), await group.device(bob)];
  await agree(a, b);
  return { group, alice, bob, a, b };
}

describe('a group’s keys on its members’ devices', () => {
  it('E2E-81: the first keys list every member, their maker is told for whom, and each reads the same key', async () => {
    const group = new Group();
    const [alice, bob] = [group.person(ALICE), group.person(BOB)];
    group.unset(CAROL);
    const [a, b] = [await group.device(alice), await group.device(bob)];
    const made = await ready(a);
    expect(made.madeFor).toEqual([ALICE, BOB, CAROL]);
    expect([...made.list.people].map(([id, e]) => [id, e.key, e.first]))
      .toEqual([[ALICE, alice.accountKey, 1], [BOB, bob.accountKey, 1], [CAROL, null, 1]]);
    const theirs = await agree(a, b);
    expect(theirs.madeFor).toBeUndefined();
    expect(group.chat!.people).toEqual([ALICE, BOB, CAROL]);
    expect(JSON.stringify(group.steps)).not.toContain(toBase64(theirs.key));
  });

  it('E2E-82: a member who sets up later is given their key in the list by the next step, read from the start', async () => {
    const group = new Group();
    const alice = group.person(ALICE);
    group.unset(BOB);
    const a = await group.device(alice);
    await ready(a);
    const bob = group.person(BOB);
    const b = await group.device(bob);
    await agree(a, b);
    expect(listIn(b).people.get(BOB)).toEqual({ key: bob.accountKey, first: 1 });
  });

  it('E2E-84: someone the list does not hold sends no step and is told they wait', async () => {
    const { group, a } = await two();
    const c = await group.device(group.person(CAROL));
    const before = group.steps.length;
    expect(await c.sync()).toEqual({ state: 'waiting', why: 'unlisted' });
    expect(group.steps.length).toBe(before);
    // A member's next step does not list them either.
    expect([...(await ready(a)).list.people.keys()]).toEqual([ALICE, BOB]);
    expect(ids(a)).not.toContain(c.id);
  });

  it('E2E-83, E2E-86: letting someone in lists them from the next key; for one already listed, or not a member, nothing changes', async () => {
    const { group, a, b } = await two();
    const carol = group.person(CAROL);
    await group.device(carol);
    group.person(DAN, false);
    const letting = (...letIn: string[]) => syncGroup({ server: a.server, store: a.deps.store, self: a.self, mine: a.mine, letIn, note: async (note) => { a.notes.push(note); } }, CHAT);
    const at = group.chat!.number;
    a.notes.length = 0;
    expect((await letting(CAROL, BOB, DAN)).state).toBe('ready');
    expect([...listIn(a).people].map(([id, e]) => [id, e.first])).toEqual([[ALICE, 1], [BOB, 1], [CAROL, at + 1]]);
    // Said once, by whom and from which key (E2E-90), on this device and on one that only followed.
    expect(a.notes).toEqual([{ number: at + 1, by: ALICE, added: [CAROL] }]);
    b.notes.length = 0;
    await ready(b);
    expect(b.notes).toEqual([{ number: at + 1, by: ALICE, added: [CAROL] }]);
  });

  it('E2E-81: whoever makes the first keys notes from which number, and for whom', async () => {
    const group = new Group();
    const [alice] = [group.person(ALICE), group.person(BOB)];
    const a = await group.device(alice);
    await ready(a);
    expect(a.notes).toEqual([{ number: 1, by: ALICE, added: [ALICE, BOB], first: true }]);
  });

  it('E2E-69: an account key of this person’s own that this device does not hold is refused, and nothing is sent', async () => {
    const { group, a } = await two();
    const mine = group.accounts.people.get(ALICE)!;
    const other = new Group().person(ALICE);
    a.held.pins.set(ALICE, { ...a.held.pins.get(ALICE)!, earlier: [other.accountKey] });
    group.lie = { people: group.read(0, a.id).people.map((p) => (p.id === ALICE ? { ...p, accountKey: other.accountKey, retiredKeys: [{ publicKey: mine.accountKey! }] } : p)) };
    const steps = group.steps.length;
    expect((await a.sync()).state).toBe('refused');
    expect(group.steps).toHaveLength(steps);
    expect(a.held.pins.get(ALICE)!.key).toBe(mine.accountKey);
  });

  it('E2E-89: a server that tells of a newer key and gives no step to it is refused, and not asked for ever', async () => {
    const { group, a } = await two();
    let asked = 0;
    const read = group.read.bind(group);
    group.read = (after, reader) => { if (++asked > 50) throw new Error('asked without end'); const now = read(after, reader); return { ...now, number: now.number + 1, steps: [] }; };
    expect((await a.sync()).state).toBe('refused');
  });

  it('E2E-85: someone who has gone is taken off the list with their devices, in one step', async () => {
    const { group, a, b } = await two();
    group.leave(BOB);
    const before = group.steps.length;
    const after = await ready(a);
    expect(group.steps.length).toBe(before + 1);
    expect([...after.list.people.keys()]).toEqual([ALICE]);
    expect(ids(a)).toEqual([a.id]);
    expect(group.chat!.people).toEqual([ALICE]);
    expect(b.held.keys.has(after.number)).toBe(false);
  });

  it('E2E-82: replaced keys: the new device waits, then a member writes the new key and takes the old device out', async () => {
    const { group, a, b } = await two();
    const again = group.person(BOB);
    const fresh = await group.device(again);
    expect(await fresh.sync()).toEqual({ state: 'waiting', why: 'unlisted' });
    const after = await agree(a, fresh);
    expect(after.changed).toEqual([BOB]);
    expect(after.list.people.get(BOB)).toEqual({ key: again.accountKey, first: 1 });
    expect(ids(a)).not.toContain(b.id);
    expect(ids(a)).toContain(fresh.id);
  });

  it('E2E-45: a verified person’s changed key: the step that lists it is applied, and nothing is sealed or sent', async () => {
    const { group, alice, a } = await two();
    const pin = a.held.pins.get(BOB)!;
    a.held.pins.set(BOB, { ...pin, verified: true });
    // Another of Alice's devices, which marked nobody, writes Bob's new key.
    const other = await group.device(alice);
    await ready(other);
    await ready(a);
    const again = group.person(BOB);
    await group.device(again);
    await ready(other);
    const before = group.steps.length;
    group.stale = true;
    expect(await a.sync()).toEqual({ state: 'blocked', people: [BOB] });
    expect(group.steps.length).toBe(before);
    expect(listIn(a).people.get(BOB)!.key).toBe(again.accountKey);
  });

  it('E2E-89: a device whose welcome is gone joins again, taking only its own old place', async () => {
    const group = new Group();
    const [a, b] = [await group.device(group.person(ALICE)), await group.device(group.person(BOB))];
    await ready(a);
    expect(group.chat!.devices).toContain(b.id);
    for (const step of group.steps) delete step.welcome;
    const before = ids(a);
    await agree(b, a);
    expect(ids(a)).toEqual(before);
    expect(group.steps.at(-1)!.welcome).toBeUndefined();
  });

  it('E2E-89: it joins again also when someone listed has gone, and then takes them off', async () => {
    const group = new Group();
    const [a, b] = [await group.device(group.person(ALICE)), await group.device(group.person(BOB))];
    group.person(CAROL);
    await ready(a);
    for (const step of group.steps) delete step.welcome;
    group.leave(CAROL);
    expect([...(await ready(b)).list.people.keys()]).toEqual([ALICE, BOB]);
    await agree(a, b);
  });

  it('E2E-102: takes neither an old welcome nor old group information at a number it has passed', async () => {
    const { group, a, b } = await two();
    const old = group.read(0, b.id);
    for (let i = 0; i < 2; i++) { group.stale = true; await ready(a); group.stale = false; await ready(b); }
    group.leave(BOB);
    await ready(a);
    group.join(BOB);
    // Come back, Bob is not listed yet; the server offers what it offered at first, and would take whatever step came of it.
    group.lie = { welcome: old.welcome, groupInfo: old.groupInfo, number: old.number, steps: [] };
    group.step = () => true;
    const held = b.held.states.get(CHAT)!;
    expect((await b.sync()).state).toBe('refused');
    expect(b.held.states.get(CHAT)).toEqual(held);
  });

  it('E2E-85: someone who leaves and comes back waits, and what they held is of no more use', async () => {
    const { group, a, b } = await two();
    group.leave(BOB);
    await ready(a);
    group.join(BOB);
    expect(await b.sync()).toEqual({ state: 'waiting', why: 'unlisted' });
  });

  // no requirement: E2E-87 also wants the sixth device to say so, which no page does yet
  it('holds five devices of a person, leaves the sixth waiting, and drops an unused one only with a step it did not cause', async () => {
    const { group, bob, a, b } = await two();
    const more = [];
    for (let i = 0; i < 4; i++) more.push(await group.device(bob));
    await ready(a);
    expect(ids(a)).toHaveLength(6);
    const sixth = await group.device(bob);
    expect(await sixth.sync()).toEqual({ state: 'waiting', why: 'devices' });
    const steps = group.steps.length;
    group.unused.add(b.id);
    await ready(a);
    // The sixth has a place now, and the step that gives it takes the unused one out.
    expect(group.steps.length).toBe(steps + 1);
    expect(ids(a)).toContain(sixth.id);
    expect(ids(a)).not.toContain(b.id);
    group.unused.add(more[0]!.id);
    await ready(a);
    expect(group.steps.length).toBe(steps + 1);
  });

  it('E2E-50: more devices than one step adds are added in as many as it takes', async () => {
    const group = new Group();
    const people = [ALICE, BOB, CAROL, DAN, 'eeeeeeee-0000-4000-8000-000000000005', 'ffffffff-0000-4000-8000-000000000006'].map((id) => group.person(id));
    const devices = [];
    for (const person of people) for (let i = 0; i < 5; i++) devices.push(await group.device(person));
    await ready(devices[0]!);
    expect(group.steps.map((s) => s.added?.length ?? 0)).toEqual([0, 25, 4]);
    await agree(devices[0]!, devices[1]!, devices.at(-1)!);
  });

  it('E2E-71: a package that cannot be added to a group is left out and dropped, and the step still adds the rest', async () => {
    const group = new Group();
    const [alice, bob] = [group.person(ALICE), group.person(BOB)];
    const [a, b, broken] = [await group.device(alice), await group.device(bob), await group.device(bob)];
    const published = group.accounts.people.get(BOB)!.devices.find((d) => d.id === broken.id)!;
    published.keyPackage = toBase64(broken.mine.published.slice(0, -10));
    await ready(a);
    expect(group.steps.at(-1)!.unusable).toEqual([broken.id]);
    expect(ids(a)).toContain(b.id);
    expect(published.keyPackage).toBeUndefined();
  });

  it('E2E-44: a group the server made, with a key of its own for someone, is not joined', async () => {
    const { group, bob, b } = await two();
    const forger = new Group();
    const fake = await forger.device(forger.person(ALICE));
    const list = { base: 0, people: new Map([[ALICE, { key: forger.accounts.people.get(ALICE)!.accountKey, first: 1 }], [BOB, { key: bob.accountKey, first: 1 }]]) };
    const made = await mls.create(fake.self, CHAT, () => true, encodeList(list));
    group.lie = { groupInfo: toBase64(await mls.groupInfo(made)), number: 3, welcome: null, steps: [] };
    b.held.states.delete(CHAT);
    expect(await b.sync()).toEqual({ state: 'refused', changed: [], again: 'listed' });
  });
});

describe('a one-to-one chat', () => {
  it('E2E-102: is not joined again by the welcome from before this device was taken out', async () => {
    const server = new Server();
    const [a, b] = [device(server, server.person(ALICE)), device(server, server.person(BOB))];
    b.deps.mine = await mls.newPackage(b.self);
    const listed = server.people.get(BOB)!.devices[0]!;
    listed.keyPackage = toBase64(b.deps.mine.published);
    /** As the real server answers: with the welcome of the step that added the reading device. */
    const joins = () => syncChat({ ...b.deps, server: { read: (chat, after) => server.read(chat, after, b.self.deviceId), step: (chat, number, step) => server.step(chat, number, step) } }, CHAT);
    await a.sync();
    await joins();
    // It came in by the welcome, with no step of its own.
    expect(server.steps).toHaveLength(2);
    listed.live = false;
    delete listed.keyPackage;
    await a.sync();
    listed.live = true;
    const out = await joins();
    // By joining by itself, at a number past the one it held.
    expect(out.state).toBe('ready');
    expect(out.state === 'ready' && out.number).toBe(4);
  });
});
