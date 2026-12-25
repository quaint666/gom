import { describe, expect, it } from 'vitest';
import type { Sealing } from '../Scripts/e2e/session.js';
import { CHAT, owner, Server, session, sessionApi } from './e2e-harness.js';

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

  // no requirement: MSG-7 is the outbox's, which tries again what this hands back
  it('a server that does not answer is a failure to try again, not a refusal', async () => {
    const { server, alice } = two();
    const away = { ok: false as const, status: 0, error: 'network' as const };
    const a = session(server, alice, { chatKeys: async () => away });
    expect(await a.seal(CHAT, 'm1', { text: 'x' })).toEqual(away);
  });
});
