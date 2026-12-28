/**
 * One device's encrypted chats, one-to-one and groups, for the page: seal a message under the newest keys, open one with whatever key it needs
 * (kept here, in the person's backup, or by catching up), and keep the backup up to date (docs/encryption.md §3, §4).
 */
import type { Api, Failure, Sealed, SealedEmoji, SealedReaction } from '../api.js';
import { fromBase64, toBase64, type Bytes, type Identity } from '../keys/crypto.js';
import { certify } from '../keys/crypto.js';
import { limits } from '../limits.js';
import type { Box } from '../keys/store.js';
import { otherPerson, syncChat, Unanswered, type ChatStore, type Sync } from './chat.js';
import { syncGroup, type GroupServer, type GroupSync, type Note } from './group.js';
import { restartDirect, restartGroup } from './restart.js';
import { fitsGroups, newPackage, type Package } from './mls.js';
import { createFormer } from './former.js';
import { createHanding } from './handing.js';
import { encryptionKey } from './handover.js';
import { isCustomSticker, NOT_OFFERED, STICKERS } from '../stickers.js';
import { openBox, sealBox, type FileRef } from './box.js';
import { messageKey, sealMessage, type Content } from './envelope.js';
import { contentName, current, header, openSealed, seenName, signerOf, type Kept, type Seen, type Meta, type Opened, type Signer } from './opening.js';
import { createPins } from './pins.js';
import { openReaction, sealReaction } from './reaction.js';
import { openRow, sealRow } from './rows.js';
import { safetyNumber, type Safety } from './safety.js';
import { approve, look, type Person } from './trust.js';

export type SessionApi = Pick<Api, 'chatKeys' | 'chatStep' | 'contentKeys' | 'addContentKeys' | 'setKeyPackage'
  | 'setEncryptionKey' | 'handKeys' | 'handovers' | 'formerKeys' | 'keptPins' | 'keepPin'>;
export type { Meta, Opened } from './opening.js';
/** A message opened, with its files when it carries a list of them: null when that list does not open. */
export type Read = Opened & { files?: FileRef[] | null };
export type Sealing =
  | { ok: true; sealed: { keyNumber: number; ciphertext: string; signature: string } }
  | { ok: false; why: 'blocked' | 'refused' | 'waiting' };
/** What a group's chats take beside a one-to-one chat's; groups.ts gives it, and is told how its keys stand. */
export interface GroupPort {
  is(chat: string): Promise<boolean>;
  synced(chat: string, result: GroupSync, people: Person[]): Promise<void>;
  note(chat: string, note: Note): Promise<void>;
  /** A one-to-one chat's keys could not be followed (`stuck`), or can again. */
  direct?(chat: string, stuck: boolean): void;
}
/** What is shown of one person's key: the safety number with it, and with the one waiting to be approved. */
export type About = Safety;

const DAY = 24 * 60 * 60 * 1000;
/** A new key package after this long, and how long the private half of a replaced one is kept: as long as it can be used. */
const RENEW = 7 * DAY, USABLE = 83 * DAY;
/** The fixed list, the ones no longer offered too (MED-11, MED-17). */
const LISTED = new Set([...STICKERS, ...NOT_OFFERED]);
/** The name a device's key package, private half and all, is kept under. */
export const packageName = (deviceId: string) => `package:${deviceId}`;
/** Kept once this device has sealed or opened a message of the chat: nothing readable is written there afterwards. */
const sealedName = (chat: string) => `sealed:${chat}`;
export function createSession(deps: { api: SessionApi; identity: Identity; userId: string; box: Box; changed?: (chat: string, people: string[]) => void;
  /** Earlier keys of this chat were handed to this person: the others are told (E2E-11). */
  given?: (chat: string, person: string) => unknown;
  /** Absent: every chat is one-to-one. */
  groups?: GroupPort; now?: () => number }) {
  const { api, identity, userId, box } = deps;
  const self = {
    userId, deviceId: identity.deviceId, deviceSecret: identity.deviceSecret, devicePublic: identity.devicePublic,
    certificate: certify(identity.accountSecret, userId, identity.deviceId, identity.devicePublic),
  };
  /** Each chat's people as last read, to check a message's sender against. */
  const people = new Map<string, Person[]>();
  const pins = createPins({ api, identity, userId, box });
  /** Threads and their groups: a thread has no keys of its own, so its group's are used; what is signed names the thread. */
  const homes = new Map<string, string>();
  const home = (chat: string) => homes.get(chat) ?? chat;
  const running = new Map<string, Promise<Sync | GroupSync>>();
  const asked = new Map<string, Promise<void>>();

  /** Adds a key to the person's backup; one that could not be added is tried again at the next chance. */
  async function save(chat: string, number: number): Promise<void> {
    const kept = await box.get<Kept>(contentName(chat, number));
    if (kept === undefined || kept.saved) return;
    const sent = await api.addContentKeys({
      accountKey: toBase64(identity.accountPublic),
      keys: [{ conversation: chat, number, sealed: await sealRow(identity.backupKey, userId, chat, number, kept.key) }],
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
    peer: (chat) => pins.peer(chat),
    savePeer: (chat, person) => pins.savePeer(chat, person),
  };

  /** Kept only when it is a list this chat can have (E2E-70): the senders and keys of messages are looked up here. */
  async function takePeople(chat: string, listed: Person[]): Promise<Person | null> {
    if (await deps.groups?.is(chat)) { people.set(chat, listed); return null; }
    const other = await otherPerson(store, chat, userId, listed);
    if (other === null) people.delete(chat); else people.set(chat, listed);
    return other;
  }

  const server = {
    read: async (chat: string, after: number) => {
      const read = await api.chatKeys(chat, after);
      if (!read.ok) throw new Unreachable(read);
      await takePeople(chat, read.data.people);
      return read.data;
    },
    step: async (chat: string, number: number, step: Parameters<SessionApi['chatStep']>[2]) => {
      const sent = await api.chatStep(chat, number, step);
      if (sent.ok) return true;
      if (sent.error === 'step_taken') return false;
      throw new Unreachable(sent);
    },
  };
  /** A group's server is the same addresses, which answer more for a group. */
  const groupServer = server as unknown as GroupServer;
  /** A step made longer ago than the server's days is not sealed under (E2E-88). */
  const old = (stepAt: string | null | undefined) => stepAt != null && (deps.now ?? Date.now)() - Date.parse(stepAt) > limits().keyRefreshDays * DAY;

  let package_: Promise<Package> | undefined;
  let renewAt = Infinity;
  /**
   * This device's key package, published: with it the other devices add this one while it is away. It is published again at each
   * start, since the server may have lost it, and replaced after a week, since it runs out (E2E-71); a failure is tried again at
   * the next one.
   */
  function published(): Promise<Package> {
    if (Date.now() > renewAt) [package_, renewAt] = [undefined, Infinity];
    return package_ ??= (async () => {
      const name = packageName(identity.deviceId);
      let mine = await box.get<Package>(name);
      const now = Date.now();
      // One made before groups cannot be added to one, so it is replaced at once.
      if (mine === undefined || now - (mine.made ?? 0) > RENEW || !fitsGroups(mine.published)) {
        const older = mine === undefined ? [] : [{ published: mine.published, secret: mine.secret, made: mine.made ?? now }, ...mine.older ?? []];
        await box.put(name, mine = { ...await newPackage(self), made: now, older: older.filter((p) => now - p.made! < USABLE) });
      }
      renewAt = mine.made! + RENEW;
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

  /** The other person of a chat as the server describes them now, with what this device has pinned of them; null: no answer. */
  async function otherOf(chat: string): Promise<{ id: string } | null> {
    // No steps are wanted, only the people.
    const read = await api.chatKeys(chat, 0x7fffffff);
    if (!read.ok) return null;
    // A mark made on another device since shows here.
    await pins.follow();
    const other = await takePeople(chat, read.data.people);
    if (other === null) return null;
    const seen = look(await store.pin(other.id), other.accountKey);
    if (seen.pin !== undefined) await store.savePin(other.id, { ...seen.pin, chat });
    // Seen here first, so the next catching up would find nothing new to say.
    if (seen.change === 'changed') deps.changed?.(chat, [other.id]);
    return { id: other.id };
  }

  const numberWith = (id: string, key: string) => safetyNumber({ id: userId, key: toBase64(identity.accountPublic) }, { id, key });

  /** What this device has of a person's key, met or not. */
  async function about(id: string): Promise<About> {
    const pin = await store.pin(id);
    return {
      number: pin === undefined ? null : await numberWith(id, pin.key),
      verified: pin?.verified === true,
      waiting: pin?.waiting === undefined ? null : await numberWith(id, pin.waiting),
    };
  }

  /** Marks a person verified, for the number that was compared; null takes the mark away (E2E-58). */
  async function mark(id: string, number: string | null): Promise<void> {
    const pin = await store.pin(id);
    if (pin === undefined) return;
    if (number === null) await store.savePin(id, { ...pin, verified: false, mark: (pin.mark ?? 0) + 1 });
    else if (pin.waiting === undefined && await numberWith(id, pin.key) === number) await store.savePin(id, { ...pin, verified: true, mark: (pin.mark ?? 0) + 1 });
  }

  /** Takes a verified person's changed key, the one whose number was shown (E2E-59). */
  async function take(id: string, number: string): Promise<void> {
    const pin = await store.pin(id);
    if (pin?.waiting !== undefined && await numberWith(id, pin.waiting) === number) await store.savePin(id, approve(pin));
  }

  async function safety(chat: string): Promise<Safety | null> {
    const other = await otherOf(chat);
    return other === null ? null : about(other.id);
  }

  /**
   * Catches this device up with a chat, once at a time. `letIn`: a group's members to list as well (E2E-83), in a turn of its own.
   * In a group with no keys yet this makes them: ask only to seal, or where keys are known to be.
   */
  function sync(chat: string, letIn?: string[]): Promise<Sync | GroupSync> {
    let now = running.get(chat);
    if (now === undefined || letIn !== undefined) {
      const before = now?.catch(() => undefined) ?? Promise.resolve();
      const next = before.then(() => catchUp(chat, letIn)).finally(() => { if (running.get(chat) === next) running.delete(chat); });
      running.set(chat, now = next);
    }
    return now;
  }

  async function catchUp(chat: string, letIn?: string[]): Promise<Sync | GroupSync> {
    const mine = await published();
    const groups = deps.groups !== undefined && await deps.groups.is(chat) ? deps.groups : undefined;
    const result = groups === undefined ? await syncChat({ server, store, self, mine, old }, chat)
      : await syncGroup({ server: groupServer, store, self, mine, old, letIn, note: (note) => groups.note(chat, note) }, chat);
    // Keys the backup did not take when they were made.
    if (result.state === 'ready') for (let number = 1; number <= result.number; number++) await save(chat, number);
    if (groups !== undefined) await groups.synced(chat, result as GroupSync, people.get(chat) ?? []);
    else {
      deps.groups?.direct?.(chat, result.state === 'refused');
      if (result.state === 'ready' && result.changed.length > 0) deps.changed?.(chat, result.changed);
    }
    // Not being able to hand keys over never stands in the way of sending.
    if (result.state === 'ready') await handing.give(chat, people.get(chat) ?? [], groups === undefined ? undefined : (result as Extract<GroupSync, { state: 'ready' }>).list).catch(() => undefined);
    return result;
  }

  /** Starts a stuck chat's keys again (E2E-89). One that is stuck no longer, or may not be started from here, is left alone. */
  async function restart(chat: string): Promise<void> {
    const before = await sync(chat);
    if (await deps.groups?.is(chat)) {
      if (!('again' in before) || before.again === undefined) return;
      await restartGroup({ server: groupServer, store, self, note: (note) => deps.groups!.note(chat, note) }, chat);
    } else {
      if (before.state !== 'refused') return;
      await restartDirect({ server, store, self }, chat);
    }
    await sync(chat);
  }

  /** The keys of this chat that the person's other devices have put in their backup. */
  function fromBackup(chat: string): Promise<void> {
    let now = asked.get(chat);
    if (now === undefined) {
      now = (async () => {
        const rows = await api.contentKeys(chat);
        if (!rows.ok) return;
        for (const { number, sealed } of rows.data.keys) {
          if (await box.get(contentName(chat, number)) !== undefined) continue;
          // One not sealed under this key is passed over.
          const key = await openRow(identity.backupKey, userId, chat, number, sealed);
          if (key !== null) await box.put(contentName(chat, number), { key, saved: true } satisfies Kept);
        }
      })().finally(() => asked.delete(chat));
      asked.set(chat, now);
    }
    return now;
  }

  const former = createFormer(api);
  const handing = createHanding({
    api, identity, userId, box, store, fromBackup, given: deps.given,
    signer: async (chat, from, device) => (await deviceKey(chat, from, device, false))?.key ?? null,
  });

  /** `fits`: whether a key opens what it is wanted for, which one handed over must do before it is kept (E2E-86). */
  async function contentKeyFor(chat: string, number: number, fits: (key: Bytes) => Promise<boolean>): Promise<Bytes | null> {
    const read = async () => (await box.get<Kept>(contentName(chat, number)))?.key ?? null;
    let key = await read();
    if (key === null) { await fromBackup(chat); key = await read(); }
    if (key === null) key = await handing.take(chat, number, fits);
    // A step that could not be made (E2E-88) may still have caught this device up.
    if (key === null) { await sync(chat).catch(() => undefined); key = await read(); }
    return key;
  }

  /**
   * The sending device's key, as `signerOf` judges it, once the person has been read and met. `left`: a person who has left a
   * group is looked for too, to check what they said there.
   */
  async function deviceKey(chat: string, sender: string, device: string, left = true): Promise<Signer | null> {
    const own = sender === userId ? toBase64(identity.accountPublic) : null;
    const member = () => people.get(chat)?.find((p) => p.id === sender);
    // Someone never met here is pinned first, by catching up; one who has left never is.
    if (await store.pin(sender) === undefined && !former.has(chat, sender)) await sync(chat);
    for (let look = 0; look < 2; look++) {
      const person = member();
      if (person?.devices.some((d) => d.id === device)) {
        const pin = await store.pin(sender);
        const signer = signerOf(person, device, pin, own);
        // Their keys were replaced and this device has not caught up (E2E-45): catching up takes the new one, or has it wait.
        if (signer !== null || person.accountKey === null || person.accountKey === pin?.key || person.accountKey === pin?.waiting) return signer;
        await sync(chat);
        return signerOf(person, device, await store.pin(sender), own);
      }
      if (look === 0) await server.read(chat, 0);
    }
    if (!left || member() !== undefined || !await deps.groups?.is(chat)) return null;
    const gone = await former.person(chat, sender, device);
    return gone === null ? null : signerOf(gone, device, await store.pin(sender), own);
  }

  /** Whether this key opens the message: a wrong one for its number does not. */
  const opens = (device: Signer, chat: string, meta: Meta, sealed: Sealed) => async (key: Bytes) =>
    await openSealed(key, device, chat, meta, sealed) !== null;

  return {
    sync,
    restart,
    adopt(thread: string, group: string): void { homes.set(thread, group); },
    /** Publishes the key package, so that others can add this device before it has opened any chat. */
    start: async (): Promise<void> => {
      await publishedEncryptionKey().catch(() => undefined);
      await published().catch(() => undefined);
    },

    /** A Failure: the server or the network, to be tried again. */
    async seal(chat: string, clientId: string, content: Content, replyTo?: string, files?: FileRef[], revision = 0): Promise<Sealing | Failure> {
      try {
        const now = await sync(home(chat));
        if (now.state !== 'ready') return { ok: false, why: now.state };
        const head = header(chat, { sender: userId, clientId }, replyTo, now.number, revision);
        const whole = files === undefined || 'sticker' in content ? content : { ...content, box: await sealBox(now.key, head, files) };
        const sealed = await sealMessage(now.key, head, whole, identity.deviceSecret);
        await box.put(sealedName(chat), true);
        return { ok: true, sealed: { keyNumber: now.number, ciphertext: toBase64(sealed.ciphertext), signature: toBase64(sealed.signature) } };
      } catch (e) {
        if (e instanceof Unreachable) return e.failure;
        throw e;
      }
    },

    /** Whether this device has sealed or opened a message of this chat. */
    async sealedHere(chat: string): Promise<boolean> {
      return await box.get(sealedName(chat)) !== undefined;
    },

    /** Null when it cannot be opened: no key for it here, or it is not what its sender signed. */
    async open(chat: string, meta: Meta, sealed: Sealed): Promise<Read | null> {
      try {
        const device = await deviceKey(home(chat), meta.sender, sealed.device);
        const key = device === null ? null : await contentKeyFor(home(chat), sealed.keyNumber, opens(device, chat, meta, sealed));
        if (device === null || key === null) return null;
        const said = await openSealed(key, device, chat, meta, sealed);
        if (said === null || ('sticker' in said && !LISTED.has(said.sticker) && !isCustomSticker(said.sticker))) return null;
        const revision = sealed.revision ?? 0;
        const name = seenName(chat, meta);
        const seen = await box.get<Seen>(name);
        if (!current(said, revision, seen)) return null;
        if (await box.get(sealedName(chat)) === undefined) await box.put(sealedName(chat), true);
        // Only what a later one is judged by is written down: an edit, and that it is a sticker.
        if (revision > (seen?.n ?? 0) || ('sticker' in said && seen === undefined))
          await box.put(name, { n: revision, ...('sticker' in said ? { sticker: true } : {}) } satisfies Seen);
        if (!('text' in said) || said.box === undefined) return said;
        return { ...said, files: await openBox(key, header(chat, meta, sealed.replyTo, sealed.keyNumber, revision), said.box) };
      } catch {
        return null;
      }
    },

    /** This person's reaction to a message, under the newest keys, as a message is (E2E-78, E2E-96). */
    async sealReaction(chat: string, messageId: string, emoji: string): Promise<{ ok: true; sealed: SealedEmoji } | Exclude<Sealing, { ok: true }> | Failure> {
      try {
        const now = await sync(home(chat));
        if (now.state !== 'ready') return { ok: false, why: now.state };
        const out = await sealReaction(now.key, { chat, messageId, reactor: userId, keyNumber: now.number }, emoji, identity.deviceSecret);
        return { ok: true, sealed: { keyNumber: now.number, sealed: toBase64(out.sealed), signature: toBase64(out.signature) } };
      } catch (e) {
        if (e instanceof Unreachable) return e.failure;
        throw e;
      }
    },

    /** Null when it cannot be opened, is not what that person's device signed, or is none of the six. */
    async openReaction(chat: string, messageId: string, reaction: SealedReaction): Promise<string | null> {
      try {
        const device = await deviceKey(home(chat), reaction.user.id, reaction.device);
        if (device === null) return null;
        const open = (key: Bytes) => openReaction(key, { chat, messageId, reactor: reaction.user.id, keyNumber: reaction.keyNumber },
          fromBase64(reaction.sealed), fromBase64(reaction.signature), device.key);
        const key = await contentKeyFor(home(chat), reaction.keyNumber, async (k) => await open(k) !== null);
        return key === null ? null : await open(key);
      } catch {
        return null;
      }
    },

    /** The key of one message, to report it with (E2E-47). */
    async reportKey(chat: string, meta: Meta, sealed: Sealed): Promise<string | null> {
      const device = await deviceKey(home(chat), meta.sender, sealed.device);
      const key = device === null ? null : await contentKeyFor(home(chat), sealed.keyNumber, opens(device, chat, meta, sealed));
      return key === null ? null : toBase64(await messageKey(key, meta.sender, meta.clientId));
    },

    safety,

    /** The other person of a one-to-one chat: verified, or a changed key taken. */
    async verify(chat: string, number: string | null): Promise<void> {
      const other = await otherOf(chat);
      if (other !== null) await mark(other.id, number);
    },
    async approve(chat: string, number: string): Promise<void> {
      const other = await otherOf(chat);
      if (other !== null) await take(other.id, number);
    },

    /** The same for a person of a group, whose pin this device already has. */
    about, mark, take,
  };
}

export type Session = ReturnType<typeof createSession>;

/** The server or the network did not answer: nothing was judged. */
export class Unreachable extends Unanswered {
  constructor(readonly failure: Failure) { super(failure.error); }
}
