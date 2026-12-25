/**
 * Bringing this device up to a chat's newest keys (docs/encryption.md §4): apply the steps it has not seen, or add itself, or make
 * the group; then take out any device nothing may be sealed to. State is saved only after the server has taken a step, and one tab
 * works at a time.
 */
import type { Bytes } from '../keys/crypto.js';
import { fromBase64, toBase64 } from '../keys/crypto.js';
import * as mls from './mls.js';
import { current, look, vouchedBy, type Leaf, type Person, type Pin } from './trust.js';

export interface ServerChat {
  suite: number | null; number: number; groupInfo: string | null;
  steps: { number: number; commit: string | null }[];
  /** The newest step that added this device, where it joins when it is not in the group. */
  welcome?: { number: number; welcome: string | null } | null;
  people: Person[];
}
export interface NewStep { suite: number; commit: string | null; groupInfo: string; devices: string[]; welcome?: string; added?: string[] }
export interface ChatServer {
  read(chat: string, after: number): Promise<ServerChat>;
  /** False: another device's step got there first. */
  step(chat: string, number: number, step: NewStep): Promise<boolean>;
}
/** What this device keeps: each chat's group and content keys, and each person's pinned account key. */
export interface ChatStore {
  state(chat: string): Promise<Bytes | null>;
  saveState(chat: string, state: Bytes): Promise<void>;
  /** Content keys are only ever added: earlier messages stay readable. */
  keep(chat: string, number: number, key: Bytes): Promise<void>;
  pin(userId: string): Promise<Pin | undefined>;
  savePin(userId: string, pin: Pin): Promise<void>;
}
export interface Deps { server: ChatServer; store: ChatStore; self: mls.Self; mine?: mls.Package }

/**
 * `ready`: messages may be sealed with `key` under `number`. `blocked`: a verified person's key changed and waits for approval.
 * `refused`: the server offered something a member's device does not accept. `changed`: whose key changed, for a line in the chat.
 */
export type Sync =
  | { state: 'ready'; number: number; key: Bytes; changed: string[] }
  | { state: 'blocked'; people: string[] }
  | { state: 'refused'; changed: string[] };

/** Thrown by a {@link ChatServer} when it got no answer to judge. */
export class Unanswered extends Error {}

/** Steps another device may win in a row before this one stops for now. */
const TRIES = 4;

const alone = <T>(chat: string, run: () => Promise<T>): Promise<T> =>
  navigator.locks === undefined ? run() : navigator.locks.request(`gom-chat-${chat}`, run) as Promise<T>;

export const syncChat = (deps: Deps, chat: string): Promise<Sync> => alone(chat, () => sync(deps, chat));

async function sync({ server, store, self, mine }: Deps, chat: string): Promise<Sync> {
  const changed: string[] = [];
  /** The welcome already tried and not for this package (made for one it has since replaced). */
  let unusable = 0;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const saved = await store.state(chat);
    let state = saved === null ? null : mls.loadState(saved);
    const now = await server.read(chat, state === null ? 0 : mls.keyNumber(state));

    const pins = new Map<string, Pin>();
    const blocked: string[] = [];
    for (const person of now.people) {
      const seen = look(await store.pin(person.id), person.accountKey);
      if (seen.pin !== undefined) {
        pins.set(person.id, seen.pin);
        await store.savePin(person.id, seen.pin);
      }
      if (seen.change === 'blocked') blocked.push(person.id);
      else if (seen.change === 'changed') changed.push(person.id);
    }
    if (blocked.length > 0) return { state: 'blocked', people: blocked };

    const person = (id: string) => now.people.find((p) => p.id === id);
    /** A device a step brings in: certified under its person's key as pinned now. */
    const added = (leaf: Leaf) => vouchedBy(leaf, [pins.get(leaf.userId)?.key].filter((k) => k !== undefined));
    /** A device already in a group may be under a key since replaced; it is taken out before anything is sealed. */
    const present = (leaf: Leaf) => {
      const pin = pins.get(leaf.userId);
      return pin !== undefined && vouchedBy(leaf, [pin.key, ...pin.earlier, ...(person(leaf.userId)?.retiredKeys.map((k) => k.publicKey) ?? [])]);
    };
    const keep = async (next: NonNullable<typeof state>) => {
      await store.keep(chat, mls.keyNumber(next), await mls.contentKey(next, chat));
      await store.saveState(chat, mls.saveState(next));
    };
    /** Sends this device's step; kept only once the server has taken it. */
    const publish = async (next: NonNullable<typeof state>, commit: Bytes | null, welcome: Bytes | null = null, added: string[] = []) => {
      const step: NewStep = {
        suite: mls.SUITE, commit: commit === null ? null : toBase64(commit), groupInfo: toBase64(await mls.groupInfo(next)),
        devices: mls.members(next).map((m) => m.deviceId), ...(welcome === null ? {} : { welcome: toBase64(welcome), added }),
      };
      if (!await server.step(chat, mls.keyNumber(next), step)) return false;
      await keep(next);
      return true;
    };

    try {
      if (now.suite !== null && now.suite !== mls.SUITE) return { state: 'refused', changed };
      if (state !== null && mls.active(state)) {
        for (const { commit } of now.steps) {
          // The commit's own new devices are checked as added ones: those not in the group before it. One since removed or
          // replaced may be under an earlier key (catching up on an old step): it is taken out before anything is sealed.
          const live = (leaf: Leaf) => person(leaf.userId)?.devices.some((d) => d.id === leaf.deviceId && d.live) === true;
          const before = new Set(mls.members(state).map((m) => m.deviceId));
          state = await mls.apply(state, fromBase64(commit!), (leaf) => (before.has(leaf.deviceId) || !live(leaf) ? present(leaf) : added(leaf)));
          if (!mls.active(state)) break;
          await keep(state);
        }
      }
      // Not in the group, or taken out of it: add itself, or make it.
      if (state === null || !mls.active(state)) {
        const offered = now.welcome;
        if (mine !== undefined && offered != null && offered.welcome !== null && offered.number > unusable) {
          try {
            await keep(await mls.welcomed(fromBase64(offered.welcome), mine, present));
            attempt--;
          } catch {
            unusable = offered.number;
          }
          continue;
        }
        if (now.groupInfo === null) {
          if (!await publish(await mls.create(self, chat, added), null)) continue;
        } else {
          const joined = await mls.join(self, fromBase64(now.groupInfo), present);
          if (!await publish(joined.state, joined.commit)) continue;
        }
        continue;
      }
      // Behind still (more steps than one answer holds).
      if (mls.keyNumber(state) < now.number) { attempt--; continue; }

      const inGroup = mls.members(state);
      const gone = inGroup.filter((m) => !current(m, person(m.userId), pins.get(m.userId)));
      if (gone.some((m) => m.deviceId === self.deviceId)) return { state: 'refused', changed };
      // Devices that are away are added by their key packages, so they can read what is sealed from here on.
      const missing = now.people.flatMap((p) => p.devices
        .filter((d) => d.live && d.keyPackage != null && !inGroup.some((m) => m.deviceId === d.id))
        .flatMap((d) => {
          const published = fromBase64(d.keyPackage!);
          const leaf = mls.packageLeaf(published);
          return leaf !== null && leaf.userId === p.id && leaf.deviceId === d.id && current(leaf, p, pins.get(p.id)) ? [{ id: d.id, published }] : [];
        }));
      if (gone.length > 0 || missing.length > 0) {
        const next = await mls.step(state, gone.map((m) => m.index), missing.map((m) => m.published), (leaf) => added(leaf) || present(leaf));
        if (!await publish(next.state, next.commit, next.welcome, missing.map((m) => m.id))) continue;
        state = next.state;
      }
      return { state: 'ready', number: mls.keyNumber(state), key: await mls.contentKey(state, chat), changed: [...new Set(changed)] };
    } catch (e) {
      // The server or the network not answering judges nothing: the caller tries again.
      if (e instanceof Unanswered) throw e;
      // A step or group that does not check out: nothing of it is kept, and nothing is sealed.
      return { state: 'refused', changed };
    }
  }
  return { state: 'refused', changed };
}
