/** A server that keeps a chat's key steps as the real one does, and devices with real keys, for the tests of encrypted chats. */
import { certify, newIdentity, toBase64 } from '../Scripts/keys/crypto.js';
import { syncChat, type ChatServer, type ChatStore, type Deps, type NewStep, type ServerChat } from '../Scripts/e2e/chat.js';
import type { Self } from '../Scripts/e2e/mls.js';
import type { Person, Pin } from '../Scripts/e2e/trust.js';

export const CHAT = 'chat-1';

export class Server implements ChatServer {
  people = new Map<string, Person>();
  suite: number | null = null;
  groupInfo: string | null = null;
  steps: (NewStep & { number: number })[] = [];

  async read(_chat: string, after: number): Promise<ServerChat> {
    return structuredClone({
      suite: this.suite, number: this.steps.length, groupInfo: this.groupInfo,
      steps: this.steps.filter((s) => s.number > after), people: [...this.people.values()],
    });
  }

  async step(_chat: string, number: number, step: NewStep): Promise<boolean> {
    if (number !== this.steps.length + 1) return false;
    this.steps.push({ ...step, number });
    this.suite = step.suite;
    this.groupInfo = step.groupInfo;
    return true;
  }

  /** A person with their account key, as the server describes them. Again for the same person: they started over. */
  person(id: string): { id: string; accountSecret: Uint8Array<ArrayBuffer>; accountKey: string } {
    const identity = newIdentity();
    const accountKey = toBase64(identity.accountPublic);
    const old = this.people.get(id);
    this.people.set(id, {
      id, accountKey,
      retiredKeys: old === undefined ? [] : [...old.retiredKeys, { publicKey: old.accountKey! }],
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
  const store: ChatStore = {
    state: async (chat) => held.states.get(chat) ?? null,
    saveState: async (chat, state) => { held.states.set(chat, state); },
    keep: async (_chat, number, key) => { if (!held.keys.has(number)) held.keys.set(number, toBase64(key)); },
    pin: async (id) => held.pins.get(id),
    savePin: async (id, pin) => { held.pins.set(id, pin); },
  };
  const deps: Deps = { server, store, self };
  return { deps, self, held, sync: () => syncChat(deps, CHAT) };
}
