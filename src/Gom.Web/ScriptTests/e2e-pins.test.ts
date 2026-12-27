import { describe, expect, it } from 'vitest';
import { certify, newIdentity, toBase64 } from '../Scripts/keys/crypto.js';
import { sealMessage } from '../Scripts/e2e/envelope.js';
import { createPins } from '../Scripts/e2e/pins.js';
import type { Pin } from '../Scripts/e2e/trust.js';
import { CHAT, owner, Server, session, sessionApi } from './e2e-harness.js';

/** Alice with a device, and Bob with one; `another` is one more of Alice's. */
async function two() {
  const server = new Server();
  const [alice, bob] = [owner(server, 'alice'), owner(server, 'bob')];
  const [a, b] = [session(server, alice), session(server, bob)];
  await a.start();
  await b.start();
  return { server, alice, bob, a, b, another: () => session(server, alice) };
}
type Page = ReturnType<typeof session>;
const verified = async (page: Page) => (await page.safety(CHAT))!.verified;
const mark = async (page: Page) => page.verify(CHAT, (await page.safety(CHAT))!.number);
const startsOver = async (server: Server, id: string) => { const again = session(server, owner(server, id)); await again.start(); return again; };

describe('pinned keys on a person’s other devices', () => {
  it('E2E-60: a mark made on one device is there on another, and taken away on one is gone on the other', async () => {
    const { a, another } = await two();
    await mark(a);
    const second = another();
    expect(await verified(second)).toBe(true);
    await second.verify(CHAT, null);
    expect(await verified(a)).toBe(false);
    await mark(a);
    expect(await verified(second)).toBe(true);
  });

  it('E2E-60: a mark is not dropped because the server returns an older copy or none', async () => {
    const { server, a } = await two();
    await a.safety(CHAT);
    const older = structuredClone(server.pins.get('alice')!);
    await mark(a);
    server.pins.set('alice', older);
    expect(await verified(a)).toBe(true);
    server.pins.delete('alice');
    expect(await verified(a)).toBe(true);
  });

  it('E2E-60: the server cannot read what is kept, and a changed row marks nothing', async () => {
    const { server, a, bob, another } = await two();
    await mark(a);
    const kept = server.pins.get('alice')!;
    expect(JSON.stringify([...kept])).not.toContain(bob.accountKey.slice(0, 20));
    const sealed = kept.get('bob')!;
    kept.set('bob', `${sealed.slice(0, 20)}${sealed[20] === 'A' ? 'B' : 'A'}${sealed.slice(21)}`);
    expect(await verified(another())).toBe(false);
  });

  it('E2E-59, E2E-60: a new device will not send to a verified friend whose key has changed', async () => {
    const { server, a, another } = await two();
    await mark(a);
    await startsOver(server, 'bob');
    // Its first act is to send: it has opened nothing yet.
    const second = another();
    expect(await second.seal(CHAT, 'm1', { text: 'x' })).toEqual({ ok: false, why: 'blocked' });
    expect((await second.safety(CHAT))!.waiting).not.toBeNull();
  });
});

describe('who a message is from', () => {
  /** A message as Alice's, signed by a device certified under a key of hers that only the server says she had. */
  async function forged(server: Server) {
    const [oldKey, device] = [newIdentity(), newIdentity()];
    const alice = server.people.get('alice')!;
    alice.retiredKeys.push({ publicKey: toBase64(oldKey.accountPublic) });
    alice.devices.push({ id: device.deviceId, publicKey: toBase64(device.devicePublic),
      certificate: toBase64(certify(oldKey.accountSecret, 'alice', device.deviceId, device.devicePublic)), live: false });
    return { device, header: { chat: CHAT, sender: 'alice', clientId: 'f1', replyTo: '', keyNumber: server.steps.length, revision: 0 } };
  }

  it('E2E-63: is marked not checked when only the server vouches for the key it was signed under', async () => {
    const { server, a, b, bob } = await two();
    await a.seal(CHAT, 'm1', { text: 'x' });
    await b.sync(CHAT);
    const { device, header } = await forged(server);
    // Somebody who holds the chat's content key makes it up: the other member's own device could.
    const rows = bob.backup.get(CHAT)!;
    expect(rows.length).toBeGreaterThan(0);
    const key = await contentKey(server, bob, header.keyNumber);
    const sealed = await sealMessage(key, header, { text: 'tôi là Alice' }, device.deviceSecret);
    expect(await b.open(CHAT, { sender: 'alice', clientId: 'f1' },
      { keyNumber: header.keyNumber, ciphertext: toBase64(sealed.ciphertext), signature: toBase64(sealed.signature), device: device.deviceId, replyTo: null }))
      .toEqual({ text: 'tôi là Alice', unchecked: true });
  });

  it('E2E-63: is not marked when this person’s devices saw that key themselves', async () => {
    const { server, a, b, bob } = await two();
    const sent = await a.seal(CHAT, 'm1', { text: 'trước' });
    await b.sync(CHAT);
    await startsOver(server, 'alice');
    await b.safety(CHAT);
    // A further device of Bob's has never seen Alice's first key: it learns it from his.
    const second = session(server, bob);
    expect(sent.ok && await second.open(CHAT, { sender: 'alice', clientId: 'm1' }, { ...sent.sealed, device: a.id, replyTo: null })).toEqual({ text: 'trước' });
  });
});

/** The chat's content key as a device of this person has it, from their backup. */
async function contentKey(server: Server, who: ReturnType<typeof owner>, number: number) {
  const { framed } = await import('../Scripts/e2e/envelope.js');
  const api = sessionApi(server, who.backup, { person: who.id });
  const rows = await api.contentKeys(CHAT);
  const row = rows.ok ? rows.data.keys.find((k) => k.number === number)! : undefined;
  const whole = Uint8Array.from(atob(row!.sealed), (c) => c.charCodeAt(0));
  const backup = await crypto.subtle.importKey('raw', who.backupKey, 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: whole.slice(0, 12), additionalData: framed('gom/content-key/v1', who.id, CHAT, String(number)) }, backup, whole.slice(12)));
}

/** The keeping of pins alone, over a server that holds what it is sent and a box of this device's. */
function keeping(identity = newIdentity(), rows = new Map<string, string>()) {
  const kept = new Map<string, unknown>();
  const box = {
    get: async <T>(name: string) => structuredClone(kept.get(name)) as T | undefined,
    put: async (name: string, value: unknown) => { kept.set(name, structuredClone(value)); },
    drop: async () => undefined,
  };
  const sent: string[] = [];
  let down = false;
  const api = {
    keptPins: async () => down ? { ok: false as const, status: 0, error: 'network' as const }
      : { ok: true as const, data: { pins: [...rows].map(([about, sealed]) => ({ about, sealed })) } },
    keepPin: async (about: string, body: { sealed: string }) => { sent.push(about); rows.set(about, body.sealed); return { ok: true as const, data: undefined }; },
  };
  return { pins: createPins({ api, identity, userId: 'me', box }), identity, rows, sent, goDown: () => { down = true; } };
}
const pin = (more: Partial<Pin> = {}): Pin => ({ key: 'a', verified: false, earlier: [], ...more });

describe('what is sent of the pins', () => {
  // no requirement: what is worth a row is the design's (docs/encryption.md)
  it('a row about oneself is sent only when there was an earlier key to remember', async () => {
    const t = keeping();
    await t.pins.save('me', pin());
    expect(t.sent).toEqual([]);
    await t.pins.save('me', pin({ earlier: ['old'] }));
    expect(t.sent).toEqual(['me']);
  });

  // no requirement: not sending twice is the design's
  it('a row the server already holds is not sent again, and one it has lost is', async () => {
    const t = keeping();
    await t.pins.save('friend', pin());
    await t.pins.save('friend', pin());
    expect(t.sent).toEqual(['friend']);
    const other = keeping(t.identity, t.rows);
    await other.pins.follow();
    await other.pins.save('friend', pin());
    expect(other.sent).toEqual([]);
    t.rows.clear();
    await t.pins.follow();
    await t.pins.save('friend', pin());
    expect(t.sent).toEqual(['friend', 'friend']);
  });

  // no requirement: what a missing answer does
  it('with no answer about the rows nothing is taken in', async () => {
    const t = keeping();
    t.goDown();
    await expect(t.pins.follow()).resolves.toEqual([]);
  });

  it('E2E-60: a pin never marked is kept as one with no marks, so a marked copy wins over it', async () => {
    const t = keeping();
    await t.pins.save('friend', pin());
    const other = keeping(t.identity, t.rows);
    expect((await other.pins.pin('friend'))!.mark).toBe(0);
  });

  it('E2E-70: who the other one of a chat is, once seen here, is not changed by a row', async () => {
    const t = keeping();
    await t.pins.save('mallory', pin({ chat: 'c1' }));
    const other = keeping(t.identity, t.rows);
    await other.pins.savePeer('c1', 'friend');
    await other.pins.follow();
    expect(await other.pins.peer('c1')).toBe('friend');
  });
});

