import { describe, expect, it } from 'vitest';
import { CHAT, owner, Server, session } from './e2e-harness.js';

/** Alice's and Bob's devices, both of which have published what they need. */
async function two() {
  const server = new Server();
  const [alice, bob] = [owner(server, 'alice'), owner(server, 'bob')];
  const [a, b] = [session(server, alice), session(server, bob)];
  await a.start();
  await b.start();
  return { server, alice, bob, a, b };
}
const startsOver = async (server: Server, id: string) => { const again = session(server, owner(server, id)); await again.start(); return again; };

describe('the safety number of a chat', () => {
  it('E2E-57: is the same on both sides, and changes when either key does', async () => {
    const { server, a, b } = await two();
    const first = (await a.safety(CHAT))!.number!;
    expect(first).toMatch(/^(\d{5} ){11}\d{5}$/);
    expect((await b.safety(CHAT))!.number).toBe(first);
    const again = await startsOver(server, 'bob');
    const second = (await a.safety(CHAT))!.number!;
    expect(second).not.toBe(first);
    expect((await again.safety(CHAT))!.number).toBe(second);
  });

  it('E2E-57: is none while the other has no keys', async () => {
    const server = new Server();
    const a = session(server, owner(server, 'alice'));
    server.people.set('bob', { id: 'bob', accountKey: null, retiredKeys: [], devices: [] });
    expect(await a.safety(CHAT)).toEqual({ number: null, verified: false, waiting: null });
  });

  it('E2E-45: a change first seen here is still said', async () => {
    const { server, a } = await two();
    await a.safety(CHAT);
    await startsOver(server, 'bob');
    await a.safety(CHAT);
    expect(a.changed).toEqual(['bob']);
  });

  it('E2E-58: the other is verified only when the person marks it, and until they take the mark away', async () => {
    const { a, b } = await two();
    await a.seal(CHAT, 'm1', { text: 'x' });
    await b.seal(CHAT, 'm2', { text: 'y' });
    const shown = (await a.safety(CHAT))!;
    expect(shown.verified).toBe(false);
    await a.verify(CHAT, shown.number);
    expect((await a.safety(CHAT))!.verified).toBe(true);
    // Bob's own page is not marked by it.
    expect((await b.safety(CHAT))!.verified).toBe(false);
    await a.verify(CHAT, null);
    expect((await a.safety(CHAT))!.verified).toBe(false);
  });

  it('E2E-58: a number that is no longer the chat’s marks nothing', async () => {
    const { server, a } = await two();
    const old = (await a.safety(CHAT))!.number;
    await startsOver(server, 'bob');
    await a.safety(CHAT);
    await a.verify(CHAT, old);
    expect((await a.safety(CHAT))!.verified).toBe(false);
  });

  it('E2E-59: a verified friend’s changed key waits with its new number, and only approving it lets words go', async () => {
    const { server, a } = await two();
    const before = (await a.safety(CHAT))!;
    await a.verify(CHAT, before.number);
    const again = await startsOver(server, 'bob');
    const now = (await a.safety(CHAT))!;
    expect(now.number).toBe(before.number);
    expect(now.waiting).toBe((await again.safety(CHAT))!.number);
    expect(await a.seal(CHAT, 'm1', { text: 'x' })).toEqual({ ok: false, why: 'blocked' });
    // Only the key whose number was shown is taken.
    await a.approve(CHAT, before.number!);
    expect((await a.safety(CHAT))!.waiting).toBe(now.waiting);
    await a.approve(CHAT, now.waiting!);
    expect(await a.safety(CHAT)).toEqual({ number: now.waiting, verified: false, waiting: null });
    expect((await a.seal(CHAT, 'm2', { text: 'x' })).ok).toBe(true);
  });
});
