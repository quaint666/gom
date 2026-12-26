/** A server that keeps a chat's key steps as the real one does, and devices with real keys, for the tests of encrypted chats. */
import { certify, fromBase64, newIdentity, toBase64 } from '../Scripts/keys/crypto.js';
import { syncChat, type ChatServer, type ChatStore, type Deps, type NewStep, type ServerChat } from '../Scripts/e2e/chat.js';
import type { Self } from '../Scripts/e2e/mls.js';
import { createSession, type SessionApi } from '../Scripts/e2e/session.js';
import type { Person, Pin } from '../Scripts/e2e/trust.js';
import type { Box } from '../Scripts/keys/store.js';
import type { Identity } from '../Scripts/keys/crypto.js';

export const CHAT = 'chat-1';

export class Server implements ChatServer {
  people = new Map<string, Person>();
  suite: number | null = null;
  groupInfo: string | null = null;
  /** When the newest step was made, as the server says; null: not said. */
  stepAt: string | null = null;
  steps: (NewStep & { number: number })[] = [];

  private welcomeFor(device: string | undefined): { number: number; welcome: string } | null {
    const since = this.steps.findLast((s) => s.restart)?.number ?? 0;
    const step = this.steps.findLast((s) => s.number > since && s.added?.includes(device ?? ''));
    return step === undefined ? null : { number: step.number, welcome: step.welcome! };
  }

  /** Keys handed to a person, as the server stores them, and each person's backup, to say what they lack. */
  handed: { to: string; from: string; device: string; number: number; sealed: string; signature: string }[] = [];
  backups = new Map<string, Owner['backup']>();

  /** What each person's devices keep about others' keys, sealed, as the server stores it. */
  pins = new Map<string, Map<string, string>>();

  private lacks(person: string): number[] {
    const has = new Set([...this.backups.get(person)?.get(CHAT)?.map((r) => r.number) ?? [], ...this.handed.filter((h) => h.to === person).map((h) => h.number)]);
    return this.steps.map((s) => s.number).filter((n) => !has.has(n));
  }

  /** Who sent each new start, as the real server gives it. */
  restarts: { number: number; device: string }[] = [];

  /** `reader`: the device of the session asking, which the real server knows. */
  async read(_chat: string, after: number, reader?: string): Promise<ServerChat> {
    return structuredClone({
      suite: this.suite, number: this.steps.length, groupInfo: this.groupInfo, stepAt: this.stepAt, welcome: this.welcomeFor(reader), restart: this.restarts.at(-1) ?? null,
      steps: this.steps.filter((s) => s.number > after), people: [...this.people.values()].map((p) => ({ ...p, lacks: this.lacks(p.id) })),
    });
  }

  async step(_chat: string, number: number, step: NewStep): Promise<boolean> {
    if (number !== this.steps.length + 1) return false;
    for (const person of this.people.values())
      for (const d of person.devices) if (step.unusable?.includes(d.id)) delete d.keyPackage;
    this.steps.push({ ...step, number });
    // A new start holds its maker's device alone.
    if (step.restart) this.restarts.push({ number, device: step.devices[0]! });
    this.suite = step.suite;
    this.groupInfo = step.groupInfo;
    return true;
  }

  /** A person with their account key, as the server describes them. Again for the same person: they started over. */
  person(id: string): { id: string; accountSecret: Uint8Array<ArrayBuffer>; accountKey: string } {
    const identity = newIdentity();
    const accountKey = toBase64(identity.accountPublic);
    const old = this.people.get(id);
    // Keys handed under an earlier generation are not given out again.
    if (old?.accountKey) this.handed = this.handed.filter((h) => h.to !== id);
    this.people.set(id, {
      id, accountKey,
      retiredKeys: !old?.accountKey ? (old?.retiredKeys ?? []) : [...old.retiredKeys, { publicKey: old.accountKey! }],
      devices: (old?.devices ?? []).map((d) => ({ ...d, live: false })),
    });
    return { id, accountSecret: identity.accountSecret, accountKey };
  }
}

export interface Held { states: Map<string, Uint8Array<ArrayBuffer>>; keys: Map<number, string>; pins: Map<string, Pin> }

export interface Device { deps: Deps; self: Self; held: Held; sync(): ReturnType<typeof syncChat> }

/** A device of this person, certified by their account key and listed by the server. */
export function device(server: Server, person: { id: string; accountSecret: Uint8Array<ArrayBuffer> }): Device {
  const keys = newIdentity();
  const certificate = certify(person.accountSecret, person.id, keys.deviceId, keys.devicePublic);
  server.people.get(person.id)!.devices.push({ id: keys.deviceId, publicKey: toBase64(keys.devicePublic), certificate: toBase64(certificate), live: true });
  const self: Self = { userId: person.id, deviceId: keys.deviceId, deviceSecret: keys.deviceSecret, devicePublic: keys.devicePublic, certificate };
  const held: Held = { states: new Map(), keys: new Map(), pins: new Map() };
  const peers = new Map<string, string>();
  const store: ChatStore = {
    state: async (chat) => held.states.get(chat) ?? null,
    saveState: async (chat, state) => { held.states.set(chat, state); },
    keep: async (_chat, number, key) => { if (!held.keys.has(number)) held.keys.set(number, toBase64(key)); },
    pin: async (id) => held.pins.get(id),
    savePin: async (id, pin) => { held.pins.set(id, pin); },
    peer: async (chat) => peers.get(chat),
    savePeer: async (chat, id) => { peers.set(chat, id); },
  };
  const deps: Deps = { server, store, self };
  return { deps, self, held, sync: () => syncChat(deps, CHAT) };
}

/** What the server holds of one person's backup, and the addresses their session uses. */
export function sessionApi(server: Server, backup: Map<string, { number: number; sealed: string }[]>, holds: { device?: string; person?: string } = {}): SessionApi {
  return {
    chatKeys: async (chat, after) => ({ ok: true, data: await server.read(chat, after, holds.device) }),
    setKeyPackage: async (keyPackage) => {
      const mine = server.people.get(holds.person ?? '')?.devices.find((d) => d.id === holds.device);
      if (mine !== undefined) mine.keyPackage = keyPackage;
      return { ok: true, data: undefined };
    },
    chatStep: async (chat, number, step) => await server.step(chat, number, step) ? { ok: true, data: undefined } : { ok: false, status: 409, error: 'step_taken' },
    contentKeys: async (chat) => ({ ok: true, data: { keys: backup.get(chat) ?? [] } }),
    addContentKeys: async ({ keys }) => {
      for (const { conversation, number, sealed } of keys) {
        const rows = backup.get(conversation) ?? [];
        if (!rows.some((r) => r.number === number)) backup.set(conversation, [...rows, { number, sealed }]);
      }
      return { ok: true, data: undefined };
    },
    setEncryptionKey: async ({ publicKey, certificate }) => {
      const me = server.people.get(holds.person ?? '');
      if (me !== undefined) Object.assign(me, { encryptionKey: publicKey, encryptionCertificate: certificate });
      return { ok: true, data: undefined };
    },
    handKeys: async (_chat, { to, keys }) => {
      for (const key of keys)
        if (!server.handed.some((h) => h.to === to && h.from === holds.person && h.number === key.number)) server.handed.push({ to, from: holds.person!, device: holds.device!, ...key });
      return { ok: true, data: undefined };
    },
    handovers: async () => ({ ok: true, data: { keys: server.handed.filter((h) => h.to === holds.person) } }),
    // Everyone is in a one-to-one chat; a group's server answers this itself.
    formerKeys: async () => ({ ok: true, data: { former: [] } }),
    keptPins: async () => ({ ok: true, data: { pins: [...server.pins.get(holds.person ?? '') ?? []].map(([about, sealed]) => ({ about, sealed })) } }),
    keepPin: async (about, { sealed }) => {
      const mine = server.pins.get(holds.person!) ?? new Map<string, string>();
      server.pins.set(holds.person!, mine.set(about, sealed));
      return { ok: true, data: undefined };
    },
  };
}

/** A person as their devices know themselves: the keys every one of them holds. */
export interface Owner { id: string; accountSecret: Uint8Array<ArrayBuffer>; accountKey: string; backupKey: Uint8Array<ArrayBuffer>; backup: Map<string, { number: number; sealed: string }[]> }

export function owner(server: Server, id: string): Owner {
  const who = { ...server.person(id), backupKey: newIdentity().backupKey, backup: new Map() };
  server.backups.set(id, who.backup);
  return who;
}

export function box(): Box {
  const held = new Map<string, unknown>();
  return { get: async <T>(name: string) => held.get(name) as T | undefined, put: async (name, value) => { held.set(name, value); },
    drop: async (prefix) => { for (const name of [...held.keys()]) if (name.startsWith(prefix)) held.delete(name); } };
}

/** A device of this person with a session of its own, as the page makes one. */
export function session(server: Server, who: Owner, over: Partial<SessionApi> = {}) {
  const fresh = newIdentity();
  const identity: Identity = { ...fresh, accountSecret: who.accountSecret, accountPublic: fromBase64(who.accountKey), backupKey: who.backupKey };
  const certificate = certify(who.accountSecret, who.id, identity.deviceId, identity.devicePublic);
  server.people.get(who.id)!.devices.push({ id: identity.deviceId, publicKey: toBase64(identity.devicePublic), certificate: toBase64(certificate), live: true });
  const changed: string[] = [];
  const given: string[] = [];
  const api = { ...sessionApi(server, who.backup, { device: identity.deviceId, person: who.id }), ...over };
  const kept = box();
  const open = () => createSession({ api, identity, userId: who.id, box: kept, changed: (_chat, people) => changed.push(...people), given: (_chat, person) => given.push(person) });
  /** `again`: the same device with its page opened anew. */
  return { id: identity.deviceId, identity, kept, changed, given, again: open, ...open() };
}
