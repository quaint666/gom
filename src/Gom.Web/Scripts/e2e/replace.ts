/**
 * Replacing a person's keys for a lost or stolen device (docs/encryption.md §6), from a browser that holds them: catch up, gather
 * every key and pin this person can open, seal them again under new keys, and send it all as one request. Nothing is thrown away
 * until the server has taken it.
 */
import type { Api, Failure, Result } from '../api.js';
import { certify, fromBase64, newIdentity, toBase64, type Bytes, type Identity } from '../keys/crypto.js';
import { setUpBody, type KeysApi, type NewKey } from '../keys/flow.js';
import { newRecoveryKey } from '../keys/recovery.js';
import type { Box, ChatBoxes, KeyStore } from '../keys/store.js';
import { encryptionKey, openKey } from './handover.js';
import { newPackage } from './mls.js';
import { contentName, openSealed, pinName, signerOf, type Kept } from './opening.js';
import { createPins } from './pins.js';
import { openRow, sealRow } from './rows.js';
import { createSession, packageName, Unreachable, type SessionApi } from './session.js';
import type { Pin } from './trust.js';

export type ReplaceApi = SessionApi & KeysApi & Pick<Api, 'conversations' | 'history' | 'allContentKeys' | 'allHandovers' | 'replaceKeys'>;
export interface ReplaceDeps { api: ReplaceApi; store: KeyStore & ChatBoxes }
/** With a backup code used, the one that takes its place. */
export type Replaced = { backupCode?: string } | undefined;
export interface Replacement extends Omit<NewKey<[]>, 'finish'> {
  finish(password: string, newPassword: string, code?: string): Promise<Result<Replaced>>;
}

/** Thrown to stop at an answer of the server's that is not the replacement's own. */
class Stopped extends Error {
  constructor(readonly failure: Failure) { super(failure.error); }
}
const got = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Stopped(result);
  return result.data;
};

/** The answers after which the server may or may not have taken the request: what was made for it is kept until that is known. */
const UNKNOWN: ReadonlySet<string> = new Set(['network', 'server', 'unauthorized', 'unknown']);
/** More than any chat's step number: the people are wanted, not the steps. */
const NO_STEPS = 0x7fffffff;

type Page<T> = (after?: { conversation: string; number: number }) => Promise<Result<{ keys: T[]; more: boolean }>>;

async function every<T extends { conversation: string; number: number }>(page: Page<T>): Promise<T[]> {
  const all: T[] = [];
  for (;;) {
    const last = all.at(-1);
    const { keys, more } = got(await page(last));
    all.push(...keys);
    if (!more || keys.length === 0) return all;
  }
}

interface Gathered {
  keys: { conversation: string; number: number; sealed: string }[];
  unreadable: { conversation: string; number: number }[];
  pins: { about: string; sealed: string }[];
  self: Pin;
}

/** The one of these keys that opens a message of this number; null where none does, or no message of it is left. */
async function opening(api: ReplaceApi, pins: ReturnType<typeof createPins>, chat: string, number: number, keys: Bytes[]): Promise<Bytes | null> {
  const people = got(await api.chatKeys(chat, NO_STEPS)).people;
  for (let before: number | undefined; ;) {
    const { messages, hasMore } = got(await api.history(chat, before));
    for (const m of messages) {
      if (m.sealed?.keyNumber !== number) continue;
      const sender = people.find((p) => p.id === m.sender.id);
      const signer = sender === undefined ? null : signerOf(sender, m.sealed.device, await pins.pin(m.sender.id), null);
      if (signer === null) continue;
      for (const key of keys) if (await openSealed(key, signer, chat, { sender: m.sender.id, clientId: m.clientId }, m.sealed) !== null) return key;
    }
    if (!hasMore || messages.length === 0) return null;
    before = messages[0]!.seq;
  }
}

/**
 * Everything the person can open, sealed again for <paramref name="next"/>. `current`: this device's keys are still the person's,
 * so it can catch up first and read what the backup keeps.
 */
async function gather({ api }: ReplaceDeps, userId: string, old: Identity, current: boolean, next: Identity, box: Box): Promise<Gathered> {
  const chats = got(await api.conversations()).filter((c) => c.kind === 'direct').map((c) => c.id);
  if (current) {
    const session = createSession({ api, identity: old, userId, box });
    for (const chat of chats) {
      try {
        await session.sync(chat);
      } catch (e) {
        // A chat that takes no step of ours (no longer friends) still gives the keys it has; no answer stops everything.
        if (!(e instanceof Unreachable) || UNKNOWN.has(e.failure.error)) throw e;
      }
    }
  }

  /** Each key to carry over: null until one that opens is found. */
  const found = new Map<string, { conversation: string; number: number; key: Bytes | null }>();
  async function take(conversation: string, number: number, from: () => Promise<Bytes | null>): Promise<void> {
    const name = `${conversation}:${number}`;
    let entry = found.get(name);
    if (entry === undefined) found.set(name, entry = { conversation, number, key: (await box.get<Kept>(contentName(conversation, number)))?.key ?? null });
    entry.key ??= await from();
  }

  for (const row of await every(api.allContentKeys))
    await take(row.conversation, row.number, () => openRow(old.backupKey, userId, row.conversation, row.number, row.sealed));

  const pins = createPins({ api, identity: old, userId, box });
  const about = new Set(await pins.follow());
  // A handed key is a claim: every one for a number that nothing above has.
  const handed = new Map<string, { conversation: string; number: number; keys: Map<string, Bytes> }>();
  for (const row of await every(api.allHandovers)) {
    await take(row.conversation, row.number, async () => null);
    const name = `${row.conversation}:${row.number}`;
    if (found.get(name)!.key !== null) continue;
    const asked = await api.chatKeys(row.conversation, NO_STEPS);
    // A group since left: what was handed there stays on record, but its people are no longer this person's to ask about.
    if (!asked.ok && asked.status === 404) continue;
    const sender = got(asked).people.find((p) => p.id === row.from);
    const signer = sender === undefined ? null : signerOf(sender, row.device, await pins.pin(row.from), null);
    const key = signer === null ? null
      : await openKey(old.accountSecret, { chat: row.conversation, to: userId, number: row.number }, fromBase64(row.sealed), fromBase64(row.signature), signer.key);
    if (key === null) continue;
    let claims = handed.get(name);
    if (claims === undefined) handed.set(name, claims = { conversation: row.conversation, number: row.number, keys: new Map() });
    claims.keys.set(toBase64(key), key);
  }
  // Where they differ, only one that opens something of its number is carried (E2E-86): the backup keeps the first for good.
  for (const [name, { conversation, number, keys }] of handed)
    found.get(name)!.key = keys.size === 1 ? [...keys.values()][0]! : await opening(api, pins, conversation, number, [...keys.values()]);

  // What this device holds and neither of those has.
  for (const chat of chats) {
    const newest = got(await api.chatKeys(chat, NO_STEPS)).number;
    for (let number = 1; number <= newest; number++) if (await box.get(contentName(chat, number)) !== undefined) await take(chat, number, async () => null);
    const peer = await pins.peer(chat);
    if (peer !== undefined) about.add(peer);
  }

  const keys: Gathered['keys'] = [];
  const unreadable: Gathered['unreadable'] = [];
  for (const { conversation, number, key } of found.values()) {
    if (key === null) unreadable.push({ conversation, number });
    else keys.push({ conversation, number, sealed: await sealRow(next.backupKey, userId, conversation, number, key) });
  }

  // The person's own row: the keys they had before, so that their other devices still check what was signed under them.
  const mine = await box.get<Pin>(pinName(userId));
  const key = toBase64(next.accountPublic);
  const earlier = [...new Set([...mine?.earlier ?? [], ...mine === undefined ? [] : [mine.key], toBase64(old.accountPublic)])].filter((k) => k !== key);
  const self: Pin = { key, verified: false, earlier, mark: (mine?.mark ?? 0) + 1 };

  const sealer = createPins({ api, identity: next, userId, box });
  const rows: Gathered['pins'] = [{ about: userId, sealed: await sealer.seal(userId, self) }];
  about.delete(userId);
  for (const person of about) {
    const pin = await box.get<Pin>(pinName(person));
    if (pin !== undefined) rows.push({ about: person, sealed: await sealer.seal(person, pin) });
  }
  return { keys, unreadable, pins: rows, self };
}

export async function beginReplace(deps: ReplaceDeps, userId: string): Promise<Replacement | Failure> {
  const { api, store } = deps;
  const kept = await store.load(userId);
  const server = await api.keys(kept?.identity.deviceId);
  if (!server.ok) return server;
  const replaces = server.data.accountKey;
  if (kept === null || kept.pending !== undefined || replaces === null) return { ok: false, status: 409, error: 'no_keys' };
  const identity = newIdentity();
  const recoveryKey = newRecoveryKey();
  const fresh = setUpBody(userId, identity, recoveryKey);

  async function send(password: string, newPassword: string, code?: string): Promise<Result<Replaced>> {
    const held = await store.load(userId);
    if (held === null) return { ok: false, status: 409, error: 'no_keys' };
    const old = held.identity;
    const current = held.aside !== true && toBase64(old.accountPublic) === replaces;
    const box = store.chats(userId);
    const gathered = await gather(deps, userId, old, current, identity, box);

    const certificate = certify(identity.accountSecret, userId, identity.deviceId, identity.devicePublic);
    const made = await newPackage({ userId, deviceId: identity.deviceId, deviceSecret: identity.deviceSecret, devicePublic: identity.devicePublic, certificate });
    // Kept before it is sent, with the private half: a friend may add this device by the package at once.
    await box.put(packageName(identity.deviceId), { ...made, made: Date.now(), older: [] });
    const encryption = await encryptionKey(identity.accountSecret, userId);
    const setUp = await fresh;
    await store.save({ ...held, next: identity });
    const sent = await api.replaceKeys({
      password, newPassword, ...(code === undefined ? {} : { code }), replaces: replaces!,
      accountKey: setUp.accountKey, wrappedKey: setUp.wrappedKey, data: setUp.data,
      encryptionKey: encryption.publicKey, encryptionCertificate: encryption.certificate,
      device: { ...setUp.device, keyPackage: toBase64(made.published) },
      keys: gathered.keys, unreadable: gathered.unreadable, pins: gathered.pins,
    });
    if (sent.ok) {
      await store.save({ userId, identity });
      await box.put(pinName(userId), gathered.self);
    } else if (!UNKNOWN.has(sent.error)) await store.save(held);
    return sent;
  }

  return {
    recoveryKey,
    made: new Date(),
    finish: async (password, newPassword, code) => {
      try {
        return await send(password, newPassword, code);
      } catch (e) {
        if (e instanceof Stopped || e instanceof Unreachable) return e.failure;
        throw e;
      }
    },
  };
}
