import { createProposal, decode, defaultProposalTypes, encode, mlsMessageDecoder, mlsMessageEncoder, privateKeyPackageDecoder, proposeAddExternal, wireformats } from 'ts-mls';
import { describe, expect, it } from 'vitest';
import { toBase64 } from '../Scripts/keys/crypto.js';
import * as mls from '../Scripts/e2e/mls.js';
import { approve } from '../Scripts/e2e/trust.js';
import { device, Server, type Device } from './e2e-harness.js';

async function ready(d: Device) {
  const result = await d.sync();
  expect(result.state).toBe('ready');
  return result as Extract<typeof result, { state: 'ready' }>;
}

/** Alice and Bob with one device each, both in the chat's keys. */
async function pair() {
  const server = new Server();
  const alice = server.person('alice');
  const bob = server.person('bob');
  const a = device(server, alice);
  const b = device(server, bob);
  await ready(a);
  await ready(b);
  await ready(a);
  return { server, alice, bob, a, b };
}

const anyone = () => true;
const context = async () => ({ cipherSuite: await mls.cipherSuite(), authService: { batchSize: 1, validateCredentialBatch: async () => ({ kind: 'ok' as const }) } });

/** A group of Alice's phone and laptop and Bob's phone, as each of them holds it. */
async function group() {
  const server = new Server();
  const [alice, bob] = [server.person('alice'), server.person('bob')];
  const [phone, laptop, other] = [device(server, alice).self, device(server, alice).self, device(server, bob).self];
  const newcomer = device(server, bob).self;
  const first = await mls.create(phone, 'chat-1', anyone);
  const second = await mls.join(laptop, 'chat-1', await mls.groupInfo(first), anyone);
  const two = await mls.apply(first, second.commit, anyone);
  const third = await mls.join(other, 'chat-1', await mls.groupInfo(two), anyone);
  return { a: await mls.apply(two, third.commit, anyone), laptop: await mls.apply(second.state, third.commit, anyone), b: third.state, newcomer };
}
type Group = Awaited<ReturnType<typeof group>>;

/** A member's device proposes taking out the device at `removed`, and commits nothing. */
async function removal(from: Group['b'], removed: number): Promise<Uint8Array<ArrayBuffer>> {
  const { message } = await createProposal({
    context: await context(), state: from, wireAsPublicMessage: true, proposal: { proposalType: defaultProposalTypes.remove, remove: { removed } },
  });
  return encode(mlsMessageEncoder, message) as Uint8Array<ArrayBuffer>;
}
const byAMember = ({ a, b }: Group) => removal(b, mls.members(a)[1]!.index);

/** A device outside the group proposes being added. */
async function byANewcomer({ a, newcomer }: Group): Promise<Uint8Array<ArrayBuffer>> {
  const mine = await mls.newPackage(newcomer);
  const published = decode(mlsMessageDecoder, mine.published);
  const info = decode(mlsMessageDecoder, await mls.groupInfo(a));
  if (published?.wireformat !== wireformats.mls_key_package || info?.wireformat !== wireformats.mls_group_info) throw new Error('not made');
  const message = await proposeAddExternal(info.groupInfo, published.keyPackage, decode(privateKeyPackageDecoder, mine.secret)!, await mls.cipherSuite());
  return encode(mlsMessageEncoder, message) as Uint8Array<ArrayBuffer>;
}

describe('a chat’s keys', () => {
  it.each([['a member’s device', byAMember], ['a device outside the group', byANewcomer]])(
    'E2E-95: a proposal from %s is refused, and leaves nothing for the next step to carry', async (_who, propose) => {
      const made = await group();
      const proposal = await propose(made);
      // Whatever came of the proposal, a device that never saw it follows this one's next step.
      const held = await mls.apply(made.a, proposal, anyone).catch(() => made.a);
      const next = await mls.step(held, [], [], anyone);
      expect(mls.members(await mls.apply(made.laptop, next.commit, anyone))).toHaveLength(3);
      await expect(mls.apply(made.a, proposal, anyone)).rejects.toThrow();
    });

  it('E2E-95: a proposal the server offers as a step is refused by a device bringing itself up to date', async () => {
    const { server, a, b } = await pair();
    const proposal = await removal(mls.loadState(b.held.states.get('chat-1')!), mls.members(mls.loadState(a.held.states.get('chat-1')!))[0]!.index);
    server.steps.push({ ...server.steps.at(-1)!, number: server.steps.length + 1, commit: toBase64(proposal) });
    const before = a.held.states.get('chat-1');

    expect((await a.sync()).state).toBe('refused');
    expect(a.held.states.get('chat-1')).toBe(before);
  });

  it('E2E-89: a server that tells of a newer key and gives no step to it is refused, and not asked for ever', async () => {
    const { server, a } = await pair();
    const read = server.read.bind(server);
    let asked = 0;
    server.read = async (chat, after) => {
      if (++asked > 50) throw new Error('asked without end');
      const now = await read(chat, after);
      return { ...now, number: now.number + 1, steps: [] };
    };
    expect((await a.sync()).state).toBe('refused');
  });

  it('E2E-2: two people’s devices agree on the same key, which the server is never sent', async () => {
    const { server, a, b } = await pair();
    const [one, other] = [await ready(a), await ready(b)];
    expect(one.number).toBe(other.number);
    expect(toBase64(one.key)).toBe(toBase64(other.key));
    expect(JSON.stringify(server.steps)).not.toContain(toBase64(one.key));
  });

  it('E2E-2: a further device of a person adds itself and gets the new key', async () => {
    const { server, bob, a, b } = await pair();
    const second = device(server, bob);
    const joined = await ready(second);
    for (const other of [a, b]) expect(toBase64((await ready(other)).key)).toBe(toBase64(joined.key));
  });

  it('E2E-44: a step that adds a device the server made up is refused, and nothing is sealed to it', async () => {
    const { server, bob, a } = await pair();
    // The server has a key of its own, not Bob's, and certifies a device with it in Bob's name.
    const forger = new Server();
    const notBob = forger.person('bob');
    forger.suite = server.suite;
    forger.groupInfo = server.groupInfo;
    forger.steps = [...server.steps];
    forger.people = new Map([...structuredClone([...server.people]), ['bob', { ...forger.people.get('bob')!, accountKey: server.people.get('bob')!.accountKey }]]);
    const intruder = device(forger, notBob);
    // Its own page accepts whatever it likes; what matters is what Alice does with the step.
    intruder.held.pins.set('bob', { key: notBob.accountKey, verified: true, earlier: [] });
    forger.people.get('bob')!.accountKey = notBob.accountKey;
    for (const id of ['alice']) intruder.held.pins.set(id, { key: server.people.get(id)!.accountKey!, verified: false, earlier: [] });
    forger.people.get('bob')!.retiredKeys = [{ publicKey: bob.accountKey }];
    await ready(intruder);
    const before = a.held.states.get('chat-1');
    server.steps = forger.steps;
    server.groupInfo = forger.groupInfo;
    server.people.get('bob')!.devices.push(forger.people.get('bob')!.devices.at(-1)!);

    expect((await a.sync()).state).toBe('refused');
    expect(a.held.states.get('chat-1')).toBe(before);
  });

  it('E2E-45: a changed account key is taken and said, and the new device is sealed to', async () => {
    const { server, a } = await pair();
    const again = server.person('bob');
    const fresh = device(server, again);
    await ready(fresh);
    const result = await ready(a);
    expect(result.changed).toEqual(['bob']);
    expect(toBase64(result.key)).toBe(toBase64((await ready(fresh)).key));
  });

  it('E2E-45: for a verified person a changed key waits for approval, and nothing is sealed until then', async () => {
    const { server, a } = await pair();
    a.held.pins.set('bob', { ...a.held.pins.get('bob')!, verified: true });
    const fresh = device(server, server.person('bob'));
    await ready(fresh);
    expect(await a.sync()).toEqual({ state: 'blocked', people: ['bob'] });
    expect(await a.sync()).toEqual({ state: 'blocked', people: ['bob'] });

    a.held.pins.set('bob', approve(a.held.pins.get('bob')!));
    expect((await ready(a)).key).toBeDefined();
  });

  it('E2E-46: a removed device is taken out by a step before anything is sealed', async () => {
    const { server, bob, a, b } = await pair();
    const second = device(server, bob);
    await ready(second);
    const old = await ready(a);
    server.people.get('bob')!.devices.find((d) => d.id === second.self.deviceId)!.live = false;
    const now = await ready(a);
    expect(now.number).toBe(old.number + 1);
    expect(server.steps.at(-1)!.devices).not.toContain(second.self.deviceId);
    expect(toBase64((await ready(b)).key)).toBe(toBase64(now.key));
    // The removed one cannot follow.
    expect(second.held.keys.get(now.number)).toBeUndefined();
  });

  it('E2E-46: a device under an account key that was started over is taken out', async () => {
    const { server, b, a } = await pair();
    const fresh = device(server, server.person('bob'));
    await ready(fresh);
    await ready(a);
    expect(server.steps.at(-1)!.devices).toEqual(expect.not.arrayContaining([b.self.deviceId]));
    expect(server.steps.at(-1)!.devices).toContain(fresh.self.deviceId);
  });

  // no requirement: two devices stepping at once is ordinary, and must end in one key
  it('a step another device wins is followed and tried again', async () => {
    const server = new Server();
    const a = device(server, server.person('alice'));
    const b = device(server, server.person('bob'));
    const [one, two] = await Promise.all([ready(a), ready(b)]);
    const newest = Math.max(one.number, two.number);
    expect((await ready(a)).number).toBe(newest);
    expect((await ready(b)).number).toBe(newest);
  });

  // no requirement: E2E-32 is the backup that will hold them
  it('keys of earlier steps are kept', async () => {
    const { a } = await pair();
    expect([...a.held.keys.keys()].sort()).toEqual([1, 2]);
  });
});
