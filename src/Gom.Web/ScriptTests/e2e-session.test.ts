import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Sealing } from '../Scripts/e2e/session.js';
import { CHAT, device, owner, Server, session, sessionApi } from './e2e-harness.js';
import * as mls from '../Scripts/e2e/mls.js';
import { fromBase64, toBase64 } from '../Scripts/keys/crypto.js';

function two() {
  const server = new Server();
  return { server, alice: owner(server, 'alice'), bob: owner(server, 'bob') };
}

/** What the server is sent, as the page would send it, and what comes back to a reader. */
async function send(from: ReturnType<typeof session>, clientId: string, text: string, replyTo?: string) {
  const out = await from.seal(CHAT, clientId, { text }, replyTo) as Extract<Sealing, { ok: true }>;
  expect(out.ok).toBe(true);
  return { ...out.sealed, device: from.id, replyTo: replyTo ?? null };
}
const by = (sender: string, clientId: string) => ({ sender, clientId });

describe('a device’s encrypted chats', () => {
  it('E2E-2: two people’s devices read each other, and what travels holds no words', async () => {
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    // Bob's device has only published its key package: it has opened no chat.
    await b.start();
    const first = await send(a, 'm1', 'chào Bình');
    expect(await b.open(CHAT, by('alice', 'm1'), first)).toEqual({ text: 'chào Bình' });
    const back = await send(b, 'm2', 'chào', 'server-id-1');
    expect(await a.open(CHAT, by('bob', 'm2'), back)).toEqual({ text: 'chào' });
    expect(JSON.stringify([first, back, server.steps])).not.toContain('chào');
  });

  it('E2E-50: the sender adds a friend’s device that has opened no chat, and what it then says opens there', async () => {
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    const sent = await send(a, 'm1', 'một');
    expect(server.steps.at(-1)!.devices).toContain(b.id);
    expect(await b.open(CHAT, by('alice', 'm1'), sent)).toEqual({ text: 'một' });
    // It joined by the welcome: it made no step of its own.
    expect(server.steps.at(-1)!.added).toEqual([b.id]);
  });

  it('E2E-88: a one-to-one chat’s step older than seven days is replaced before the next words are sealed', async () => {
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    await send(a, 'm1', 'một');
    const steps = server.steps.length;
    server.stepAt = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString();
    await send(a, 'm2', 'hai');
    expect(server.steps).toHaveLength(steps);
    server.stepAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const step = server.step.bind(server);
    vi.spyOn(server, 'step').mockImplementation(async (chat, number, sent) => { const taken = await step(chat, number, sent); server.stepAt = null; return taken; });
    const third = await send(a, 'm3', 'ba');
    expect(server.steps).toHaveLength(steps + 1);
    expect(third.keyNumber).toBe(steps + 1);
    expect(await b.open(CHAT, by('alice', 'm3'), third)).toEqual({ text: 'ba' });
  });

  it('E2E-88: a step exactly seven days old is still sealed under, and a moment older is not', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-01T00:00:00Z') });
    try {
      const { server, alice, bob } = two();
      const [a, b] = [session(server, alice), session(server, bob)];
      await b.start();
      await send(a, 'm1', 'một');
      const steps = server.steps.length;
      const week = 7 * 24 * 60 * 60 * 1000;
      server.stepAt = new Date(Date.now() - week).toISOString();
      await send(a, 'm2', 'hai');
      expect(server.steps).toHaveLength(steps);
      server.stepAt = new Date(Date.now() - week - 1).toISOString();
      const step = server.step.bind(server);
      vi.spyOn(server, 'step').mockImplementation(async (chat, number, sent) => { const taken = await step(chat, number, sent); server.stepAt = null; return taken; });
      await send(a, 'm3', 'ba');
      expect(server.steps).toHaveLength(steps + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('E2E-44: a key package the server made up for a friend is not added', async () => {
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    // The server's own device and package, certified by a key that is not Bob's, listed as his.
    const forger = new Server();
    const fake = session(forger, owner(forger, 'bob'));
    await fake.start();
    server.people.get('bob')!.devices.push(...forger.people.get('bob')!.devices);
    await send(a, 'm1', 'x');
    expect(server.steps.at(-1)!.devices).not.toContain(fake.id);
    expect(server.steps.at(-1)!.devices).toContain(b.id);
  });

  it('E2E-32: a further device reads what was said before it, from the person’s backup', async () => {
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    const early = await send(a, 'm1', 'trước');
    expect(await b.open(CHAT, by('alice', 'm1'), early)).toEqual({ text: 'trước' });
    await send(b, 'm2', 'sau');
    const later = session(server, bob);
    expect(await later.open(CHAT, by('alice', 'm1'), early)).toEqual({ text: 'trước' });
    expect(JSON.stringify([...bob.backup])).not.toContain('trước');
  });

  it('E2E-32: a key the backup did not take is added at the next chance', async () => {
    const { server, alice } = two();
    const real = sessionApi(server, alice.backup);
    let away = true;
    const a = session(server, alice, { addContentKeys: async (body) => away ? { ok: false, status: 0, error: 'network' } : real.addContentKeys(body) });
    await send(a, 'm1', 'một');
    expect(alice.backup.size).toBe(0);
    away = false;
    session(server, alice);   // another device: a step, so the first one has something to catch up with
    await send(a, 'm2', 'hai');
    await a.sync(CHAT);
    expect(alice.backup.get(CHAT)!.map((r) => r.number)).toContain(1);
  });

  it('E2E-48: a message whose words, answered message or sender were changed on the way does not open', async () => {
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    const sent = await send(a, 'm1', 'đúng');
    expect(await b.open(CHAT, by('alice', 'm1'), { ...sent, replyTo: 'another' })).toBeNull();
    expect(await b.open(CHAT, by('bob', 'm1'), sent)).toBeNull();
    expect(await b.open(CHAT, by('alice', 'm1'), sent)).toEqual({ text: 'đúng' });
  });

  it('E2E-45: a changed key of the other person is said', async () => {
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await send(a, 'm1', 'x');
    await b.sync(CHAT);
    session(server, owner(server, 'bob'));
    await send(a, 'm2', 'y');
    expect(a.changed).toContain('bob');
  });

  /** Alice has written; only then does Bob set up his keys, and open nothing but his own session. */
  async function bobComesLate() {
    const server = new Server();
    const alice = owner(server, 'alice');
    // Bob is a friend with no keys yet.
    server.people.set('bob', { id: 'bob', accountKey: null, retiredKeys: [], devices: [] });
    const a = session(server, alice);
    const early = await send(a, 'm1', 'trước');
    const bob = owner(server, 'bob');
    const b = session(server, bob);
    await b.start();
    return { server, alice, bob, a, b, early };
  }

  it('E2E-56: a friend who sets up keys later is given the earlier ones by the other’s device', async () => {
    const { server, bob, a, b, early } = await bobComesLate();
    expect(await b.open(CHAT, by('alice', 'm1'), early)).toBeNull();
    await a.sync(CHAT);
    expect(await b.open(CHAT, by('alice', 'm1'), early)).toEqual({ text: 'trước' });
    // Kept in Bob's own backup, so his next device needs nobody.
    expect(bob.backup.get(CHAT)!.map((r) => r.number)).toContain(1);
    expect(JSON.stringify(server.handed)).not.toContain('trước');
  });

  it('E2E-86: a handed key that is not even readable does not stand in the way of another member’s good one', async () => {
    const { server, a, b, early } = await bobComesLate();
    await a.sync(CHAT);
    server.handed.unshift({ ...server.handed[0]!, sealed: '***' });
    expect(await b.open(CHAT, by('alice', 'm1'), early)).toEqual({ text: 'trước' });
  });

  it('E2E-56: a device of the other’s that joined since hands them over too, and says to whom', async () => {
    const { server, alice, b, early } = await bobComesLate();
    const newer = session(server, alice);
    await newer.sync(CHAT);
    expect(await b.open(CHAT, by('alice', 'm1'), early)).toEqual({ text: 'trước' });
  });

  it('E2E-56: the other is told once that a friend who came late was given the earlier keys', async () => {
    const { a } = await bobComesLate();
    await a.sync(CHAT);
    await a.sync(CHAT);
    expect(a.given).toEqual(['bob']);
  });

  it('E2E-56: nothing is said of a friend who had keys all along and has only not looked yet', async () => {
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    await send(a, 'm1', 'x');
    await send(a, 'm2', 'y');
    expect(a.given).toEqual([]);
  });

  it('E2E-56: a friend who started over is given nothing from before', async () => {
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    const early = await send(a, 'm1', 'trước');
    const again = session(server, owner(server, 'bob'));
    await again.start();
    await a.sync(CHAT);
    // Nor by a device of Alice's that never saw the old key.
    await session(server, alice).sync(CHAT);
    expect(server.handed).toEqual([]);
    expect(await again.open(CHAT, by('alice', 'm1'), early)).toBeNull();
  });

  it('E2E-54: an encryption key the friend’s account key did not certify is handed nothing', async () => {
    const { server, a } = await bobComesLate();
    const forger = new Server();
    await session(forger, owner(forger, 'bob')).start();
    const { encryptionKey, encryptionCertificate } = forger.people.get('bob')!;
    Object.assign(server.people.get('bob')!, { encryptionKey, encryptionCertificate });
    await a.sync(CHAT);
    expect(server.handed).toEqual([]);
  });

  it('E2E-56: a handed key that was changed on the way is not taken', async () => {
    const { server, a, b, early } = await bobComesLate();
    await a.sync(CHAT);
    const signature = server.handed[0]!.signature;
    server.handed[0]!.signature = `${signature.startsWith('A') ? 'B' : 'A'}${signature.slice(1)}`;
    expect(await b.open(CHAT, by('alice', 'm1'), early)).toBeNull();
  });

  // no requirement: MSG-7 is the outbox's, which tries again what this hands back
  it('a server that does not answer is a failure to try again, not a refusal', async () => {
    const { server, alice } = two();
    const away = { ok: false as const, status: 0, error: 'network' as const };
    const a = session(server, alice, { chatKeys: async () => away });
    expect(await a.seal(CHAT, 'm1', { text: 'x' })).toEqual(away);
  });
});

/** A third person the server slips into Alice and Bob's chat, with a device of their own that is ready to be added. */
async function intruder(server: Server) {
  const mallory = session(server, owner(server, 'mallory'));
  await mallory.start();
  return mallory;
}

describe('a one-to-one chat takes two people', () => {
  it('E2E-70: a third person the server lists is not added, pinned or handed keys, and nothing is sealed', async () => {
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    await send(a, 'm1', 'trước');
    const mallory = await intruder(server);
    const steps = server.steps.length;

    expect(await a.seal(CHAT, 'm2', { text: 'sau' })).toEqual({ ok: false, why: 'refused' });
    expect(server.steps.length).toBe(steps);
    expect(server.steps.at(-1)!.devices).not.toContain(mallory.id);
    expect(server.handed.filter((h) => h.to === 'mallory')).toEqual([]);
    expect(await a.kept.get('pin:mallory')).toBeUndefined();
  });

  it('E2E-70: another person listed in the place of the one first seen is refused', async () => {
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    await send(a, 'm1', 'trước');
    await intruder(server);
    server.people.delete('bob');

    expect(await a.seal(CHAT, 'm2', { text: 'sau' })).toEqual({ ok: false, why: 'refused' });
    expect(server.handed.filter((h) => h.to === 'mallory')).toEqual([]);
  });

  it('E2E-70: a further device of the person knows who the other one is', async () => {
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    await send(a, 'm1', 'trước');
    const later = session(server, alice);
    await intruder(server);
    server.people.delete('bob');
    // And the old group is withheld too, which would otherwise give the swap away.
    [server.steps, server.groupInfo, server.suite] = [[], null, null];

    expect(await later.seal(CHAT, 'm2', { text: 'sau' })).toEqual({ ok: false, why: 'refused' });
    expect(server.handed.filter((h) => h.to === 'mallory')).toEqual([]);
  });
});

describe('key packages', () => {
  afterEach(() => { vi.useRealTimers(); });
  const DAY = 24 * 60 * 60 * 1000;
  const published = (server: Server, id: string) => server.people.get('bob')!.devices.find((d) => d.id === id)?.keyPackage;
  function clock() {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
    return (days: number) => vi.setSystemTime(Date.now() + days * DAY);
  }

  it('E2E-71: a device away for weeks can still be added', async () => {
    const later = clock();
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    later(60);
    const sent = await send(a, 'm1', 'một');
    expect(server.steps.at(-1)!.devices).toContain(b.id);
    expect(await b.open(CHAT, by('alice', 'm1'), sent)).toEqual({ text: 'một' });
  });

  it('E2E-71: a package that has run out is passed over, and the message still goes', async () => {
    const later = clock();
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    later(120);
    await send(a, 'm1', 'một');
    expect(server.steps.at(-1)!.devices).toContain(a.id);
    expect(server.steps.at(-1)!.devices).not.toContain(b.id);
    // Dropped by the server too, or it would go on saying the chat's keys are out of date.
    expect(published(server, b.id)).toBeUndefined();
  });

  it('E2E-71: a page left open publishes a new one too: not at seven days, a moment later', async () => {
    const later = clock();
    const { server, bob } = two();
    server.person('alice');
    const b = session(server, bob);
    await b.start();
    const first = published(server, b.id);
    later(7);
    await b.sync(CHAT);
    expect(published(server, b.id)).toBe(first);
    vi.setSystemTime(Date.now() + 1);
    await b.sync(CHAT);
    expect(published(server, b.id)).not.toBe(first);
  });

  // no requirement: a start with no connection; E2E-71 rests on the next chance taking it up
  it('a package the server did not take is sent again, the same one, and nothing is sealed meanwhile', async () => {
    const { server, alice } = two();
    const sent: string[] = [];
    let there = false;
    const real = sessionApi(server, alice.backup, {});
    const a = session(server, alice, { setKeyPackage: async (p) => { sent.push(p); return there ? real.setKeyPackage(p) : { ok: false, status: 0, error: 'network' }; } });
    await a.start();
    expect(await a.seal(CHAT, 'm1', { text: 'x' })).toMatchObject({ ok: false, error: 'network' });
    there = true;
    expect(await a.seal(CHAT, 'm1', { text: 'x' })).toMatchObject({ ok: true });
    expect(new Set(sent).size).toBe(1);
    expect(sent).toHaveLength(3);
  });

  it('E2E-71: a new package is published after a week, and one made for the old one still opens', async () => {
    const later = clock();
    const { server, alice, bob } = two();
    const [a, b] = [session(server, alice), session(server, bob)];
    await b.start();
    const old = published(server, b.id);
    const sent = await send(a, 'm1', 'một');   // Bob is added by the old one
    later(8);
    await b.again().start();
    expect(published(server, b.id)).not.toBe(old);
    const steps = server.steps.length;
    expect(await b.again().open(CHAT, by('alice', 'm1'), sent)).toEqual({ text: 'một' });
    // By the welcome: it made no step of its own.
    expect(server.steps.length).toBe(steps);
  });
});

describe('a group offered for another chat', () => {
  /** Bob's device, a group it made for some other chat, and the server holding that as this chat's. */
  async function elsewhere(server: Server, bob: ReturnType<typeof owner>, add?: string) {
    const other = device(server, bob);
    const made = await mls.create(other.self, 'another-chat', () => true);
    const next = add === undefined ? null : await mls.step(made, [], [fromBase64(add)], () => true);
    const state = next?.state ?? made;
    server.suite = mls.SUITE;
    server.groupInfo = toBase64(await mls.groupInfo(state));
    return { other, welcome: next?.welcome ?? null };
  }

  it('E2E-72: is not joined from its group information, and nothing is sealed into it', async () => {
    const { server, alice, bob } = two();
    const a = session(server, alice);
    const { other } = await elsewhere(server, bob);
    server.steps = [{ number: 1, suite: mls.SUITE, commit: null, groupInfo: server.groupInfo!, devices: [other.self.deviceId] }];

    expect(await a.seal(CHAT, 'm1', { text: 'x' })).toEqual({ ok: false, why: 'refused' });
    expect(server.steps).toHaveLength(1);
  });

  it('E2E-72: is not joined by its welcome either', async () => {
    const { server, alice, bob } = two();
    const a = session(server, alice);
    await a.start();
    const mine = server.people.get('alice')!.devices.find((d) => d.id === a.id)!.keyPackage!;
    const { other, welcome } = await elsewhere(server, bob, mine);
    server.steps = [{ number: 1, suite: mls.SUITE, commit: null, groupInfo: server.groupInfo!, devices: [other.self.deviceId, a.id], added: [a.id], welcome: toBase64(welcome!) }];

    expect(await a.seal(CHAT, 'm1', { text: 'x' })).toEqual({ ok: false, why: 'refused' });
    expect(server.steps).toHaveLength(1);
  });
});
