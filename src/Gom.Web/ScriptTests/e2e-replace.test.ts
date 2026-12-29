/** Replacing a person's keys for a lost or stolen device: their history, pins and marks under the new keys, on their devices. */
import { describe, expect, it } from 'vitest';
import type { Failure, Result, Sealed } from '../Scripts/api.js';
import { beginReplace, type ReplaceApi } from '../Scripts/e2e/replace.js';
import { givable, sealKey } from '../Scripts/e2e/handover.js';
import { fromBase64, newIdentity, toBase64 } from '../Scripts/keys/crypto.js';
import { createSession } from '../Scripts/e2e/session.js';
import { discard, keyState } from '../Scripts/keys/flow.js';
import { pinName } from '../Scripts/e2e/opening.js';
import { CHAT, owner, Server, session, sessionApi, type Owner } from './e2e-harness.js';
import { browser, no, ok } from './keys-fake.js';

type Device = ReturnType<typeof session>;
type Body = Parameters<ReplaceApi['replaceKeys']>[0];

/** The replacement as the server takes it, over the harness's server (its own rules are tested on the server). */
function take(server: Server, who: Owner, body: Body): Result<{ backupCode?: string } | undefined> {
  const person = server.people.get(who.id)!;
  if (body.replaces !== person.accountKey) return no('keys_changed');
  const held = [...who.backup].flatMap(([chat, rows]) => rows.map((r) => `${chat}:${r.number}`))
    .concat(server.handed.filter((h) => h.to === who.id).map((h) => `${CHAT}:${h.number}`));
  const said = new Set([...body.keys, ...body.unreadable].map((k) => `${k.conversation}:${k.number}`));
  if (held.some((k) => !said.has(k))) return no('keys_behind');
  server.people.set(who.id, {
    ...person, accountKey: body.accountKey, retiredKeys: [...person.retiredKeys, { publicKey: person.accountKey! }],
    encryptionKey: body.encryptionKey, encryptionCertificate: body.encryptionCertificate,
    devices: [...person.devices.map((d) => ({ ...d, live: false })), { ...body.device, live: true }],
  });
  who.backup.clear();
  for (const { conversation, number, sealed } of body.keys) who.backup.set(conversation, [...who.backup.get(conversation) ?? [], { number, sealed }]);
  server.handed = server.handed.filter((h) => h.to !== who.id);
  server.pins.set(who.id, new Map(body.pins.map((p) => [p.about, p.sealed])));
  return ok(undefined);
}

/** One person's browser with its keys, as Settings has it when "A device was lost or stolen" is chosen. */
async function browserOf(server: Server, who: Owner, device: Device, stored: Said[] = []) {
  const kept = browser();
  const store = { ...kept.store, chats: () => device.kept };
  await store.save({ userId: who.id, identity: device.identity });
  const sent: Body[] = [];
  let answer: ((real: () => Result<{ backupCode?: string } | undefined>) => Result<{ backupCode?: string } | undefined> | Failure) | undefined;
  const serverKey = () => server.people.get(who.id)!.accountKey;
  const api: ReplaceApi = {
    ...sessionApi(server, who.backup, { device: device.id, person: who.id }),
    keys: async (id) => ok({
      accountKey: serverKey(), backup: { wrappedKey: '', data: '', version: 1, updatedAt: '' },
      device: server.people.get(who.id)!.devices.some((d) => d.id === id && d.live) ? 'known' : 'unknown',
    }),
    setUpKeys: async () => no('keys_exist'),
    joinDevice: async () => ok(undefined),
    startOverKeys: async () => no('keys_changed'),
    newBackup: async () => no('keys_changed'),
    conversations: async () => ok([{ id: CHAT, kind: 'direct' } as never]),
    history: async () => ok({
      messages: stored.map((m, i) => ({ id: `id-${i}`, seq: i + 1, clientId: m.meta.clientId, sender: { id: m.meta.sender }, sealed: { ...m.sealed, replyTo: null } }) as never),
      hasMore: false, lastSeq: stored.length,
    }),
    // A page of one, so that more than one page is read.
    allContentKeys: async (after) => {
      const rows = [...who.backup].flatMap(([conversation, keys]) => keys.map((k) => ({ conversation, ...k }))).sort((a, b) => a.number - b.number);
      const left = after === undefined ? rows : rows.filter((r) => r.number > after.number);
      return ok({ keys: left.slice(0, 1), more: left.length > 1 });
    },
    allHandovers: async (after) => {
      const rows = server.handed.filter((h) => h.to === who.id && h.number > (after?.number ?? 0)).sort((a, b) => a.number - b.number)
        .map(({ to: _, ...h }) => ({ conversation: CHAT, ...h }));
      // As the server pages them: never between two rows of one number.
      const page = rows.filter((r) => r.number === rows[0]?.number);
      return ok({ keys: page, more: rows.length > page.length });
    },
    replaceKeys: async (body) => {
      sent.push(structuredClone(body));
      const real = () => take(server, who, body);
      return answer === undefined ? real() : answer(real);
    },
  };
  return {
    api, store, sent,
    answers: (how: typeof answer) => { answer = how; },
    begin: () => beginReplace({ api, store }, who.id),
    async replace(password = 'right', newPassword = 'new') {
      const next = await beginReplace({ api, store }, who.id);
      if (!('finish' in next)) return next;
      return next.finish(password, newPassword);
    },
    /** Another device of theirs afterwards, given the new keys, with nothing kept. */
    async another(): Promise<Device> {
      const { identity } = (await store.load(who.id))!;
      const again = session(server, { ...who, accountSecret: identity.accountSecret, accountKey: toBase64(identity.accountPublic), backupKey: identity.backupKey });
      await again.start();
      return again;
    },
  };
}

async function two() {
  const server = new Server();
  const [alice, bob] = [owner(server, 'alice'), owner(server, 'bob')];
  const [a, b] = [session(server, alice), session(server, bob)];
  await a.start();
  await b.start();
  return { server, alice, bob, a, b };
}

let sends = 0;
/** What `from` writes now, as the server would keep it. */
async function say(from: Device, person: string, text: string) {
  const clientId = `m${++sends}`;
  const out = await from.seal(CHAT, clientId, { text });
  if (!out.ok) throw new Error('not sealed');
  return { meta: { sender: person, clientId }, sealed: { ...out.sealed, device: from.id } satisfies Sealed };
}
type Said = Awaited<ReturnType<typeof say>>;
const read = async (by: Device, said: Said) => by.open(CHAT, said.meta, said.sealed);

describe('replacing the keys for a lost or stolen device', () => {
  it('E2E-67: every earlier message still opens, under the new keys, on the person’s other device', async () => {
    const { server, alice, a, b } = await two();
    const hers = await say(a, 'alice', 'mine');
    const his = await say(b, 'bob', 'yours');
    await read(a, his);
    const page = await browserOf(server, alice, a);
    expect(await page.replace()).toEqual(ok(undefined));

    const other = await page.another();
    expect(await read(other, hers)).toEqual({ text: 'mine' });
    expect(await read(other, his)).toEqual({ text: 'yours' });
    expect(page.sent[0]!.unreadable).toEqual([]);
  });

  it('E2E-67: a key only this device holds, never taken by the backup, goes too', async () => {
    const server = new Server();
    const [alice, bob] = [owner(server, 'alice'), owner(server, 'bob')];
    const a = session(server, alice, { addContentKeys: async () => no('server', 500) });
    const b = session(server, bob);
    await a.start();
    await b.start();
    const hers = await say(a, 'alice', 'only here');
    expect(alice.backup.size).toBe(0);
    const page = await browserOf(server, alice, a);
    expect((await page.replace()).ok).toBe(true);

    expect(await read(await page.another(), hers)).toEqual({ text: 'only here' });
  });

  it('E2E-67: the key of the chat’s first number goes too when only this device holds it', async () => {
    const server = new Server();
    const [alice, bob] = [owner(server, 'alice'), owner(server, 'bob')];
    // Bob has no device yet, so what she writes is under the first number there is.
    const a = session(server, alice, { addContentKeys: async () => no('server', 500) });
    await a.start();
    const hers = await say(a, 'alice', 'the very first');
    expect(hers.sealed.keyNumber).toBe(1);
    expect(bob.backup.size).toBe(0);
    const page = await browserOf(server, alice, a);
    page.api.addContentKeys = async () => no('server', 500);
    expect((await page.replace()).ok).toBe(true);

    expect(await read(await page.another(), hers)).toEqual({ text: 'the very first' });
  });

  it('E2E-68: replaced twice, the person’s own row goes once, one mark on, with both earlier keys', async () => {
    const { server, alice, a } = await two();
    await say(a, 'alice', 'x');
    const page = await browserOf(server, alice, a);
    expect((await page.replace()).ok).toBe(true);
    await (await page.another()).sync(CHAT);
    expect((await page.replace()).ok).toBe(true);

    expect(page.sent[1]!.pins.filter((p) => p.about === 'alice')).toHaveLength(1);
    const own = (await a.kept.get<{ mark: number; earlier: string[] }>(pinName('alice')))!;
    expect(own.mark).toBe(2);
    expect(own.earlier).toEqual([alice.accountKey, page.sent[0]!.accountKey]);
  });

  // no requirement: a server that answers wrongly is not asked for ever
  it('a server that says there are more keys and gives none is asked no further', async () => {
    const { server, alice, a } = await two();
    const page = await browserOf(server, alice, a);
    let asked = 0;
    page.api.allContentKeys = async () => (++asked > 3 ? no('server', 500) : ok({ keys: [], more: true }));
    expect((await page.replace()).ok).toBe(true);
    expect(asked).toBe(1);
  });

  it('E2E-67: a key only handed to the person, never opened, goes too', async () => {
    const server = new Server();
    const [alice, bob] = [owner(server, 'alice'), owner(server, 'bob')];
    const b = session(server, bob);
    await b.start();
    const his = await say(b, 'bob', 'before you came');
    const a = session(server, alice);
    await a.start();
    await b.sync(CHAT);
    expect(server.handed.length).toBeGreaterThan(0);
    // Her device never opens the message: the handover is all there is of its key.
    const page = await browserOf(server, alice, a);
    expect((await page.replace()).ok).toBe(true);

    expect(await read(await page.another(), his)).toEqual({ text: 'before you came' });
  });

  it('E2E-86: of two keys handed for a number, only the one that opens a message of it is sealed into the backup', async () => {
    const server = new Server();
    const [alice, bob] = [owner(server, 'alice'), owner(server, 'bob')];
    const b = session(server, bob);
    await b.start();
    const his = await say(b, 'bob', 'before you came');
    const a = session(server, alice);
    await a.start();
    await b.sync(CHAT);
    // Before it, one signed as it should be and sealed to her, of a key that opens nothing.
    const real = server.handed.find((h) => h.number === his.sealed.keyNumber)!;
    const pin = { key: alice.accountKey, verified: false, earlier: [] };
    const row = { chat: CHAT, to: 'alice', number: real.number };
    const wrong = await sealKey(givable(server.people.get('alice')!, pin, fromBase64)!, row, new Uint8Array(32), b.identity.deviceSecret);
    server.handed.unshift({ ...real, sealed: toBase64(wrong.sealed), signature: toBase64(wrong.signature) });
    const page = await browserOf(server, alice, a, [his]);
    expect((await page.replace()).ok).toBe(true);

    expect(await read(await page.another(), his)).toEqual({ text: 'before you came' });
  });

  it('E2E-67: a key handed in a group the person has since left is named as unreadable, and the replacement goes through', async () => {
    const { server, alice, a } = await two();
    const page = await browserOf(server, alice, a);
    const { chatKeys, allHandovers } = page.api;
    // The handover stays on record after they leave; the group's keys are then not theirs to read.
    page.api.allHandovers = async (after) => {
      if (after !== undefined) return allHandovers(after);
      return ok({ keys: [{ conversation: 'left-group', from: 'bob', device: 'd', number: 1, sealed: toBase64(new Uint8Array(80)), signature: toBase64(new Uint8Array(64)) }], more: false });
    };
    page.api.chatKeys = async (chat, after) => (chat === 'left-group' ? no('unknown', 404) : chatKeys(chat, after));
    expect(await page.replace()).toEqual(ok(undefined));
    expect(page.sent[0]!.unreadable).toEqual([{ conversation: 'left-group', number: 1 }]);
  });

  it('E2E-67: a key that cannot be opened is named as such, and the replacement goes through', async () => {
    const { server, alice, a } = await two();
    await say(a, 'alice', 'x');
    alice.backup.set(CHAT, [...alice.backup.get(CHAT)!, { number: 99, sealed: toBase64(new Uint8Array(60)) }]);
    const page = await browserOf(server, alice, a);
    expect((await page.replace()).ok).toBe(true);

    expect(page.sent[0]!.unreadable).toEqual([{ conversation: CHAT, number: 99 }]);
    expect(page.sent[0]!.keys.length).toBeGreaterThan(0);
  });

  it('E2E-68: a verified mark follows to the other device, and the person’s earlier messages are still checked there', async () => {
    const { server, alice, a, b } = await two();
    const hers = await say(a, 'alice', 'mine');
    const his = await say(b, 'bob', 'yours');
    await read(a, his);
    await a.verify(CHAT, (await a.safety(CHAT))!.number);
    const page = await browserOf(server, alice, a);
    expect((await page.replace()).ok).toBe(true);

    const other = await page.another();
    expect((await other.safety(CHAT))!.verified).toBe(true);
    // Neither marked "not checked" (E2E-63).
    expect(await read(other, hers)).toEqual({ text: 'mine' });
    expect(await read(other, his)).toEqual({ text: 'yours' });
  });

  it('E2E-65: afterwards the friend and the new keys go on writing, and the friend is told the key changed', async () => {
    const { server, alice, a, b } = await two();
    await say(a, 'alice', 'before');
    await say(b, 'bob', 'before too');
    const page = await browserOf(server, alice, a);
    expect((await page.replace()).ok).toBe(true);
    const { identity } = (await page.store.load('alice'))!;

    // This browser goes on as the device the request named.
    const added = server.people.get('alice')!.devices.find((d) => d.id === identity.deviceId)!;
    expect(added.live).toBe(true);
    const sinceBob = await say(b, 'bob', 'after');
    expect(b.changed).toContain('alice');
    // Its own storage, as the browser keeps it: the key package the replacement published is what the friend added it by.
    const same = createSession({ api: sessionApi(server, alice.backup, { device: identity.deviceId, person: 'alice' }), identity, userId: 'alice', box: a.kept });
    expect(await same.open(CHAT, sinceBob.meta, sinceBob.sealed)).toEqual({ text: 'after' });
    const reply = await say({ ...a, ...same, id: identity.deviceId }, 'alice', 'got it');
    expect(await read(b, reply)).toEqual({ text: 'got it' });
  });

  /** She replaces her keys and writes before he has done anything more; the same storage still holds what the old device kept. */
  async function writesFirst({ server, alice, a, b }: Awaited<ReturnType<typeof two>>) {
    await read(b, await say(a, 'alice', 'before'));
    await read(a, await say(b, 'bob', 'his before'));
    const page = await browserOf(server, alice, a);
    expect((await page.replace()).ok).toBe(true);
    const { identity } = (await page.store.load('alice'))!;
    const same = createSession({ api: sessionApi(server, alice.backup, { device: identity.deviceId, person: 'alice' }), identity, userId: 'alice', box: a.kept });
    return say({ ...a, ...same, id: identity.deviceId }, 'alice', 'me first');
  }

  it('E2E-45: the new keys writing first are taken by the friend, said in the chat, and the message opens', async () => {
    const all = await two();
    const first = await writesFirst(all);

    expect(await read(all.b, first)).toEqual({ text: 'me first' });
    expect(all.b.changed).toEqual(['alice']);
  });

  it('E2E-45: from a person marked verified they wait for approval, and the message stays shut', async () => {
    const all = await two();
    await all.b.verify(CHAT, (await all.b.safety(CHAT))!.number);
    const first = await writesFirst(all);

    expect(await read(all.b, first)).toBeNull();
    expect((await all.b.safety(CHAT))!.waiting).not.toBeNull();
    expect(all.b.changed).toEqual([]);
  });

  it('E2E-64: the two-step code goes with it when there is one, and not otherwise', async () => {
    const { server, alice, a } = await two();
    const page = await browserOf(server, alice, a);
    page.answers(() => no('invalid_code', 400));
    const next = await page.begin();
    if (!('finish' in next)) throw new Error('no replacement');
    await next.finish('right', 'new', '123456');
    await next.finish('right', 'new');
    expect(page.sent.map((b) => b.code)).toEqual(['123456', undefined]);
    expect(page.sent[1]).not.toHaveProperty('code');
  });

  it('E2E-67: a chat that takes no more steps, as with someone no longer a friend, does not stop it and gives the keys it has', async () => {
    const { server, alice, a } = await two();
    const hers = await say(a, 'alice', 'before we fell out');
    const page = await browserOf(server, alice, a);
    // Something to step for, and a server that lets no step through.
    server.stepAt = '2020-01-01T00:00:00Z';
    page.api.chatStep = async () => no('not_friends', 409);
    expect(await page.replace()).toEqual(ok(undefined));
    server.stepAt = null;
    expect(page.sent[0]!.keys.map((k) => k.number)).toContain(hers.sealed.keyNumber);
  });

  it('E2E-65: with no answer from a chat nothing is sent at all', async () => {
    const { server, alice, a } = await two();
    await say(a, 'alice', 'x');
    const page = await browserOf(server, alice, a);
    server.stepAt = '2020-01-01T00:00:00Z';
    page.api.chatStep = async () => no('network', 0);
    expect(await page.replace()).toMatchObject({ ok: false, error: 'network' });
    expect(page.sent).toEqual([]);
    expect((await page.store.load('alice'))!.next).toBeUndefined();
  });

  it('E2E-70: after replacing, the person’s next device still knows who the other one of the chat is', async () => {
    const { server, alice, a, b } = await two();
    await say(a, 'alice', 'x');
    const page = await browserOf(server, alice, a);
    expect((await page.replace()).ok).toBe(true);
    // The new device writes, which keeps a row about the person themselves as well as one about the friend.
    const first = await page.another();
    await say(first, 'alice', 'y');
    const later = await page.another();
    expect((await later.sync(CHAT)).state).toBe('ready');
    expect(await read(b, await say(later, 'alice', 'z'))).toEqual({ text: 'z' });
  });

  it('E2E-65: each replacement makes a new account key, device key, backup key and recovery key', async () => {
    const { server, alice, a } = await two();
    const page = await browserOf(server, alice, a);
    const next = await page.begin();
    if (!('finish' in next)) throw new Error('no replacement');
    expect((await next.finish('right', 'new')).ok).toBe(true);
    const { identity } = (await page.store.load('alice'))!;
    expect(identity.accountPublic).not.toEqual(a.identity.accountPublic);
    expect(identity.deviceId).not.toBe(a.id);
    expect(identity.devicePublic).not.toEqual(a.identity.devicePublic);
    expect(identity.backupKey).not.toEqual(a.identity.backupKey);
    expect(next.recoveryKey).toMatch(/^([0-9A-Z]{4}-){15}[0-9A-Z]{4}$/);
    expect(page.sent[0]).toMatchObject({ password: 'right', newPassword: 'new', replaces: alice.accountKey });
    expect(JSON.stringify(page.sent[0])).not.toContain(next.recoveryKey);
  });

  it('E2E-65: with the answer lost, the next start finds the server holds the new keys and carries on with them', async () => {
    const { server, alice, a } = await two();
    const page = await browserOf(server, alice, a);
    page.answers((real) => { real(); return no('network', 0); });
    expect(await page.replace()).toMatchObject({ ok: false, error: 'network' });

    expect(await keyState(page, 'alice')).toBe('ready');
    const kept = (await page.store.load('alice'))!;
    expect(toBase64(kept.identity.accountPublic)).toBe(server.people.get('alice')!.accountKey);
    expect(kept.next).toBeUndefined();
  });

  it('E2E-24: one that never arrived is said as a key not in use, until acknowledged, and the old keys stay', async () => {
    const { server, alice, a } = await two();
    const page = await browserOf(server, alice, a);
    page.answers(() => no('network', 0));
    await page.replace();

    expect(await keyState(page, 'alice')).toBe('unused');
    expect(await keyState(page, 'alice')).toBe('unused');
    await discard(page, 'alice');
    expect(await keyState(page, 'alice')).toBe('ready');
    expect((await page.store.load('alice'))!.identity.deviceId).toBe(a.id);
  });

  it('E2E-24: nothing is held back after a refusal, and the same new key is sent with the next try', async () => {
    const { server, alice, a } = await two();
    const page = await browserOf(server, alice, a);
    const next = await page.begin();
    if (!('finish' in next)) throw new Error('no replacement');
    page.answers(() => no('wrong_password', 400));
    expect(await next.finish('wrong', 'new')).toMatchObject({ error: 'wrong_password' });
    expect((await page.store.load('alice'))!.next).toBeUndefined();
    expect(await keyState(page, 'alice')).toBe('ready');

    page.answers(undefined);
    expect((await next.finish('right', 'new')).ok).toBe(true);
    expect(page.sent[1]!.accountKey).toBe(page.sent[0]!.accountKey);
  });

  it('E2E-65: keys replaced elsewhere meanwhile are not replaced over', async () => {
    const { server, alice, a } = await two();
    const page = await browserOf(server, alice, a);
    const next = await page.begin();
    if (!('finish' in next)) throw new Error('no replacement');
    server.person('alice');
    expect(await next.finish('right', 'new')).toMatchObject({ error: 'keys_changed' });
    expect((await page.store.load('alice'))!.identity.deviceId).toBe(a.id);
  });

  it('E2E-67: a device whose keys were replaced elsewhere sends what it holds, naming the keys the server has now', async () => {
    const { server, alice, a } = await two();
    const hers = await say(a, 'alice', 'held here');
    // Someone else started over in her name: this device's keys are set aside.
    const theirs = newIdentity();
    const person = server.people.get('alice')!;
    server.people.set('alice', { ...person, accountKey: toBase64(theirs.accountPublic), retiredKeys: [{ publicKey: alice.accountKey }] });
    alice.backup.clear();
    const page = await browserOf(server, alice, a);
    await page.store.save({ userId: 'alice', identity: a.identity, aside: true });
    const steps = server.steps.length;
    expect((await page.replace()).ok).toBe(true);
    // Keys no longer the person's are not used to catch up (E2E-25).
    expect(server.steps.length).toBe(steps);

    expect(page.sent[0]!.replaces).toBe(toBase64(theirs.accountPublic));
    expect(await read(await page.another(), hers)).toEqual({ text: 'held here' });
    // The keys someone else put in her name are not carried over as ones she had.
    expect((await a.kept.get<{ earlier: string[] }>('pin:alice'))!.earlier).toEqual([alice.accountKey]);
  });

  it('E2E-64: a browser with no keys has nothing to replace them from', async () => {
    const { server, alice, a } = await two();
    const page = await browserOf(server, alice, a);
    await page.store.wipe('alice');
    expect(await page.begin()).toMatchObject({ ok: false, error: 'no_keys' });
  });
});
