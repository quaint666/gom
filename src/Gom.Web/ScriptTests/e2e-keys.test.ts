import { describe, expect, it } from 'vitest';
import { toBase64 } from '../Scripts/keys/crypto.js';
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

describe('a chat’s keys', () => {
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
