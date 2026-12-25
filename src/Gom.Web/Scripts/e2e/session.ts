/**
 * One device's encrypted one-to-one chats, for the page: seal a message under the newest keys, open one with whatever key it needs
 * (kept here, in the person's backup, or by catching up), and keep the backup up to date (docs/encryption.md §3, §4).
 */
import type { Api, Failure, Sealed } from '../api.js';
import { fromBase64, toBase64, type Bytes, type Identity } from '../keys/crypto.js';
import { certify } from '../keys/crypto.js';
import type { Box } from '../keys/store.js';
import { syncChat, Unanswered, type ChatStore, type Sync } from './chat.js';
import { newPackage, type Package } from './mls.js';
import { encryptionKey, givable, openKey, sealKey } from './handover.js';
import { framed, messageKey, openMessage, sealMessage, type Content, type Header } from './envelope.js';
import { createPins } from './pins.js';
import { safetyNumber, type Safety } from './safety.js';
import { approve, look, vouchedBy, type Person, type Pin } from './trust.js';

export type SessionApi = Pick<Api, 'chatKeys' | 'chatStep' | 'contentKeys' | 'addContentKeys' | 'setKeyPackage'
  | 'setEncryptionKey' | 'handKeys' | 'handovers' | 'keptPins' | 'keepPin'>;
/** What the signature covers that travels readably. */
export interface Meta { sender: string; clientId: string }
/** A message opened; `unchecked`: its sender is vouched for by the server alone (E2E-63). */
export type Opened = Content & { unchecked?: true };
export type Sealing =
  | { ok: true; sealed: { keyNumber: number; ciphertext: string; signature: string } }
  | { ok: false; why: 'blocked' | 'refused' };

const NONCE = 12;
const contentName = (chat: string, number: number) => `key:${chat}:${number}`;
/** The most keys one request hands over, as the server takes them. */
const AT_ONCE = 100;
const absentName = (chat: string, person: string) => `absent:${chat}:${person}`;
/** A kept content key, and whether the person's backup has it. */
interface Kept { key: Bytes; saved: boolean }

export function createSession(deps: { api: SessionApi; identity: Identity; userId: string; box: Box; changed?: (chat: string, people: string[]) => void;
  /** Earlier keys of this chat were handed to this person: the others are told (E2E-11). */
  given?: (chat: string, person: string) => void }) {
  const { api, identity, userId, box } = deps;
  const self = {
    userId, deviceId: identity.deviceId, deviceSecret: identity.deviceSecret, devicePublic: identity.devicePublic,
    certificate: certify(identity.accountSecret, userId, identity.deviceId, identity.devicePublic),
  };
  /** Each chat's people as last read, to check a message's sender against. */
  const people = new Map<string, Person[]>();
  const pins = createPins({ api, identity, userId, box });
  const running = new Map<string, Promise<Sync>>();
  const asked = new Map<string, Promise<void>>();

  const backupKey = () => crypto.subtle.importKey('raw', identity.backupKey, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const rowFor = (chat: string, number: number) => framed('gom/content-key/v1', userId, chat, String(number));

  /** Adds a key to the person's backup; one that could not be added is tried again at the next chance. */
  async function save(chat: string, number: number): Promise<void> {
    const kept = await box.get<Kept>(contentName(chat, number));
    if (kept === undefined || kept.saved) return;
    const nonce = crypto.getRandomValues(new Uint8Array(NONCE));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: rowFor(chat, number) }, await backupKey(), kept.key));
    const sent = await api.addContentKeys({
      accountKey: toBase64(identity.accountPublic),
      keys: [{ conversation: chat, number, sealed: toBase64(new Uint8Array([...nonce, ...sealed])) }],
    });
    if (sent.ok) await box.put(contentName(chat, number), { key: kept.key, saved: true } satisfies Kept);
  }

  const store: ChatStore = {
    // The group state is this device's own: another identity (the keys restored again) starts from nothing.
    state: async (chat) => await box.get<Bytes>(`state:${identity.deviceId}:${chat}`) ?? null,
    saveState: async (chat, state) => { await box.put(`state:${identity.deviceId}:${chat}`, state); },
    keep: async (chat, number, key) => {
      if (await box.get(contentName(chat, number)) === undefined) await box.put(contentName(chat, number), { key, saved: false } satisfies Kept);
      await save(chat, number);
    },
    pin: (person) => pins.pin(person),
    savePin: (person, pin) => pins.save(person, pin),
  };

  const server = {
    read: async (chat: string, after: number) => {
      const read = await api.chatKeys(chat, after);
      if (!read.ok) throw new Unreachable(read);
      people.set(chat, read.data.people);
      return read.data;
    },
    step: async (chat: string, number: number, step: Parameters<SessionApi['chatStep']>[2]) => {
      const sent = await api.chatStep(chat, number, step);
      if (sent.ok) return true;
      if (sent.error === 'step_taken') return false;
      throw new Unreachable(sent);
    },
  };

  let package_: Promise<Package> | undefined;
  /**
   * This device's key package, made once and published: with it the other devices add this one while it is away. It is published
   * again at each start, since the server may have lost it; a failure is tried again at the next one.
   */
  function published(): Promise<Package> {
    return package_ ??= (async () => {
      const name = `package:${identity.deviceId}`;
      let mine = await box.get<Package>(name);
      if (mine === undefined) await box.put(name, mine = await newPackage(self));
      const sent = await api.setKeyPackage(toBase64(mine.published));
      if (!sent.ok) throw new Unreachable(sent);
      return mine;
    })().catch((e: unknown) => { package_ = undefined; throw e; });
  }

  let publishedKey: Promise<void> | undefined;
  /** The account's encryption key, so others can hand this person earlier keys. Tried again at the next chance if it fails. */
  function publishedEncryptionKey(): Promise<void> {
    return publishedKey ??= (async () => {
      const mine = await encryptionKey(identity.accountSecret, userId);
      const sent = await api.setEncryptionKey({ accountKey: toBase64(identity.accountPublic), ...mine });
      if (!sent.ok) throw new Unreachable(sent);
    })().catch((e: unknown) => { publishedKey = undefined; throw e; });
  }

  /** Gives the other person the keys of this chat they have no other way to (E2E-56). One not sent is tried again next time. */
  async function handOver(chat: string): Promise<void> {
    for (const person of people.get(chat) ?? []) {
      if (person.id === userId) continue;
      // Remembered, to say so once they have come and been given the keys.
      if (!person.accountKey) { await box.put(absentName(chat, person.id), true); continue; }
      if (!person.lacks?.length) continue;
      const recipient = givable(person, await store.pin(person.id), fromBase64);
      if (recipient === null) continue;
      // A device that joined since holds only the newer ones itself: the rest are in the person's backup.
      for (const number of person.lacks) if (await box.get(contentName(chat, number)) === undefined) { await fromBackup(chat); break; }
      const keys: { number: number; sealed: string; signature: string }[] = [];
      for (const number of person.lacks) {
        const kept = await box.get<Kept>(contentName(chat, number));
        if (kept === undefined) continue;
        const out = await sealKey(recipient, { chat, to: person.id, number }, kept.key, identity.deviceSecret);
        keys.push({ number, sealed: toBase64(out.sealed), signature: toBase64(out.signature) });
        if (keys.length === AT_ONCE) break;
      }
      if (keys.length === 0) continue;
      const sent = await api.handKeys(chat, { to: person.id, accountKey: person.accountKey, keys });
      if (sent.ok && await box.get<boolean>(absentName(chat, person.id)) === true) {
        await box.put(absentName(chat, person.id), false);
        deps.given?.(chat, person.id);
      }
    }
  }

  /** The keys of this chat that the other person's devices handed to this one's (checked, then kept in the backup too). */
  async function fromHandover(chat: string): Promise<void> {
    const rows = await api.handovers(chat);
    if (!rows.ok) return;
    for (const { from, device, number, sealed, signature } of rows.data.keys) {
      if (await box.get(contentName(chat, number)) !== undefined) continue;
      const signer = (await deviceKey(chat, from, device))?.key ?? null;
      if (signer === null) continue;
      const key = await openKey(identity.accountSecret, { chat, to: userId, number }, fromBase64(sealed), fromBase64(signature), signer);
      if (key !== null) await store.keep(chat, number, key);
    }
  }

  /** The other person of a chat as the server describes them now, with what this device has pinned of them; null: no answer. */
  async function otherOf(chat: string): Promise<{ id: string; pin: Pin | undefined } | null> {
    // No steps are wanted, only the people.
    const read = await api.chatKeys(chat, 0x7fffffff);
    if (!read.ok) return null;
    people.set(chat, read.data.people);
    // A mark made on another device since shows here.
    await pins.follow();
    const other = read.data.people.find((p) => p.id !== userId);
    if (other === undefined) return null;
    const seen = look(await store.pin(other.id), other.accountKey);
    if (seen.pin !== undefined) await store.savePin(other.id, seen.pin);
    // Seen here first, so the next catching up would find nothing new to say.
    if (seen.change === 'changed') deps.changed?.(chat, [other.id]);
    return { id: other.id, pin: seen.pin };
  }

  const numberWith = (id: string, key: string) => safetyNumber({ id: userId, key: toBase64(identity.accountPublic) }, { id, key });

  async function safety(chat: string): Promise<Safety | null> {
    const other = await otherOf(chat);
    if (other === null) return null;
    const { id, pin } = other;
    return {
      number: pin === undefined ? null : await numberWith(id, pin.key),
      verified: pin?.verified === true,
      waiting: pin?.waiting === undefined ? null : await numberWith(id, pin.waiting),
    };
  }

  /** Catches this device up with a chat, once at a time. */
  function sync(chat: string): Promise<Sync> {
    let now = running.get(chat);
    if (now === undefined) {
      now = published().then((mine) => syncChat({ server, store, self, mine }, chat)).then(async (result) => {
        // Keys the backup did not take when they were made.
        if (result.state === 'ready') for (let number = 1; number <= result.number; number++) await save(chat, number);
        if (result.state === 'ready' && result.changed.length > 0) deps.changed?.(chat, result.changed);
        // Not being able to hand keys over never stands in the way of sending.
        if (result.state === 'ready') await handOver(chat).catch(() => undefined);
        return result;
      }).finally(() => running.delete(chat));
      running.set(chat, now);
    }
    return now;
  }

  /** The keys of this chat that the person's other devices have put in their backup. */
  function fromBackup(chat: string): Promise<void> {
    let now = asked.get(chat);
    if (now === undefined) {
      now = (async () => {
        const rows = await api.contentKeys(chat);
        if (!rows.ok) return;
        const key = await backupKey();
        for (const { number, sealed } of rows.data.keys) {
          if (await box.get(contentName(chat, number)) !== undefined) continue;
          const whole = fromBase64(sealed);
          try {
            const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: whole.slice(0, NONCE), additionalData: rowFor(chat, number) }, key, whole.slice(NONCE));
            await box.put(contentName(chat, number), { key: new Uint8Array(opened), saved: true } satisfies Kept);
          } catch { /* not sealed under this key: passed over */ }
        }
      })().finally(() => asked.delete(chat));
      asked.set(chat, now);
    }
    return now;
  }

  async function contentKeyFor(chat: string, number: number): Promise<Bytes | null> {
    const read = async () => (await box.get<Kept>(contentName(chat, number)))?.key ?? null;
    let key = await read();
    if (key === null) { await fromBackup(chat); key = await read(); }
    if (key === null) { await fromHandover(chat); key = await read(); }
    if (key === null) { await sync(chat); key = await read(); }
    return key;
  }

  /**
   * The sending device's key, when it is that person's: certified under an account key of theirs. `unchecked`: under one only the
   * server says they had, which none of this person's devices ever saw (E2E-63).
   */
  async function deviceKey(chat: string, sender: string, device: string): Promise<{ key: Bytes; unchecked: boolean } | null> {
    // Someone never met here is pinned first, by catching up.
    if (await store.pin(sender) === undefined) await sync(chat);
    for (let look = 0; look < 2; look++) {
      const person = people.get(chat)?.find((p) => p.id === sender);
      const found = person?.devices.find((d) => d.id === device);
      if (person !== undefined && found !== undefined) {
        const pin = await store.pin(sender);
        const seen = [...(pin === undefined ? [] : [pin.key, ...pin.earlier]), ...(sender === userId ? [toBase64(identity.accountPublic)] : [])];
        const leaf = { userId: sender, deviceId: device, publicKey: fromBase64(found.publicKey), certificate: fromBase64(found.certificate) };
        if (vouchedBy(leaf, seen)) return { key: leaf.publicKey as Bytes, unchecked: false };
        return vouchedBy(leaf, person.retiredKeys.map((k) => k.publicKey)) ? { key: leaf.publicKey as Bytes, unchecked: true } : null;
      }
      if (look === 0) await server.read(chat, 0);
    }
    return null;
  }

  const header = (chat: string, meta: Meta, replyTo: string | null | undefined, keyNumber: number): Header =>
    ({ chat, sender: meta.sender, clientId: meta.clientId, replyTo: replyTo ?? '', keyNumber, revision: 0 });

  return {
    sync,
    /** Publishes the key package, so that others can add this device before it has opened any chat. */
    start: async (): Promise<void> => {
      await publishedEncryptionKey().catch(() => undefined);
      await published().catch(() => undefined);
    },

    /** A Failure: the server or the network, to be tried again. */
    async seal(chat: string, clientId: string, content: Content, replyTo?: string): Promise<Sealing | Failure> {
      try {
        const now = await sync(chat);
        if (now.state !== 'ready') return { ok: false, why: now.state };
        const sealed = await sealMessage(now.key, header(chat, { sender: userId, clientId }, replyTo, now.number), content, identity.deviceSecret);
        return { ok: true, sealed: { keyNumber: now.number, ciphertext: toBase64(sealed.ciphertext), signature: toBase64(sealed.signature) } };
      } catch (e) {
        if (e instanceof Unreachable) return e.failure;
        throw e;
      }
    },

    /** Null when it cannot be opened: no key for it here, or it is not what its sender signed. */
    async open(chat: string, meta: Meta, sealed: Sealed): Promise<Opened | null> {
      try {
        const device = await deviceKey(chat, meta.sender, sealed.device);
        const key = device === null ? null : await contentKeyFor(chat, sealed.keyNumber);
        if (device === null || key === null) return null;
        const content = await openMessage(key, header(chat, meta, sealed.replyTo, sealed.keyNumber),
          { ciphertext: fromBase64(sealed.ciphertext), signature: fromBase64(sealed.signature) }, device.key);
        return content !== null && device.unchecked ? { ...content, unchecked: true } : content;
      } catch {
        return null;
      }
    },

    /** The key of one message, to report it with (E2E-47). */
    async reportKey(chat: string, meta: Meta, sealed: Sealed): Promise<string | null> {
      const key = await contentKeyFor(chat, sealed.keyNumber);
      return key === null ? null : toBase64(await messageKey(key, meta.sender, meta.clientId));
    },

    safety,

    /** Marks the other verified, for the number the person compared; null takes the mark away (E2E-58). */
    async verify(chat: string, number: string | null): Promise<void> {
      const other = await otherOf(chat);
      if (other?.pin === undefined) return;
      const { id, pin } = other;
      if (number === null) await store.savePin(id, { ...pin, verified: false, mark: (pin.mark ?? 0) + 1 });
      else if (pin.waiting === undefined && await numberWith(id, pin.key) === number) await store.savePin(id, { ...pin, verified: true, mark: (pin.mark ?? 0) + 1 });
    },

    /** Takes a verified person's changed key, the one whose number was shown (E2E-59). */
    async approve(chat: string, number: string): Promise<void> {
      const other = await otherOf(chat);
      if (other?.pin?.waiting !== undefined && await numberWith(other.id, other.pin.waiting) === number) await store.savePin(other.id, approve(other.pin));
    },
  };
}

export type Session = ReturnType<typeof createSession>;

/** The server or the network did not answer: nothing was judged. */
class Unreachable extends Unanswered {
  constructor(readonly failure: Failure) { super(failure.error); }
}
