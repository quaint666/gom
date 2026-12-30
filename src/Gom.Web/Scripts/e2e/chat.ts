/**
 * Bringing this device up to a chat's newest keys (docs/encryption.md §4): apply the steps it has not seen, or add itself, or make
 * the group; then take out any device nothing may be sealed to. State is saved only after the server has taken a step, and one tab
 * works at a time.
 */
import type { Bytes } from '../keys/crypto.js';
import { fromBase64, toBase64 } from '../keys/crypto.js';
import type { ClientState } from 'ts-mls';
import * as mls from './mls.js';
import { direct, inPlaceOf, type Restarted, type Rules } from './rules.js';
import { approve, current, look, vouchedBy, type Leaf, type Person, type Pin } from './trust.js';

export interface ServerChat {
  suite: number | null; number: number; groupInfo: string | null;
  /** `restart`: a new group, which no commit leads to. */
  steps: { number: number; commit: string | null; restart?: boolean }[];
  /** The newest start again of the chat's keys, and the device that made it. */
  restart?: { number: number; device: string } | null;
  /** The newest step that added this device, where it joins when it is not in the group. */
  welcome?: { number: number; welcome: string | null } | null;
  people: Person[];
  /** When the newest step was made, as the server says. */
  stepAt?: string | null;
}
export interface NewStep {
  suite: number; commit: string | null; groupInfo: string; devices: string[]; welcome?: string; added?: string[];
  /** Devices whose key package could not be used: the server drops it, or would go on calling the keys out of date (E2E-71). */
  unusable?: string[];
  /** The keys are started again: a new group of the sender's device alone (E2E-89). */
  restart?: true;
}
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
  /** Who the other one of a one-to-one chat was first seen to be. */
  peer(chat: string): Promise<string | undefined>;
  savePeer(chat: string, userId: string): Promise<void>;
}
export interface Deps {
  server: ChatServer; store: ChatStore; self: mls.Self; mine?: mls.Package;
  /** Whether a step made then is too old to seal under, so that another is made first (E2E-88). */
  old?: Old | undefined;
}
export type Old = (stepAt: string | null | undefined) => boolean;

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

/**
 * The other person of a one-to-one chat, or null when the server's list is not to be believed: it is exactly this person and one
 * other, the one first seen for this chat (E2E-70). Nobody else is added, pinned or handed keys.
 */
export async function otherPerson(store: Pick<ChatStore, 'peer' | 'savePeer'>, chat: string, me: string, people: Person[]): Promise<Person | null> {
  const others = people.filter((p) => p.id !== me);
  const [other] = others;
  if (people.length !== 2 || others.length !== 1 || other === undefined) return null;
  const first = await store.peer(chat);
  if (first === undefined) await store.savePeer(chat, other.id);
  else if (first !== other.id) return null;
  return other;
}

export const syncChat = (deps: Deps, chat: string): Promise<Sync> => alone(chat, () => sync(deps, chat));
/** One device's work on a chat's keys at a time, in all its tabs. */
export const oneAtATime = alone;

/** What this device goes by for a chat's people once it has met them as the server now describes them. */
export interface Met { pins: Map<string, Pin>; changed: string[]; blocked: string[] }

/**
 * Pins what the server says of each person's account key, or takes note that it changed (E2E-45). Null: it offers this device's
 * own person a key this device does not hold. `direct`: the one-to-one chat these are met in, which the others' pins remember
 * (E2E-70); a group's leave that as it is.
 */
export async function meet(store: Pick<ChatStore, 'pin' | 'savePin'>, self: mls.Self, people: Person[], direct?: string): Promise<Met | null> {
  const met: Met = { pins: new Map(), changed: [], blocked: [] };
  for (const person of people) {
    let seen = look(await store.pin(person.id), person.accountKey);
    // One's own key is not the server's to vouch for or a pin to approve: it is the one this device holds.
    if (seen.change === 'blocked' && person.id === self.userId) {
      const own = { userId: self.userId, deviceId: self.deviceId, publicKey: self.devicePublic, certificate: self.certificate };
      if (!vouchedBy(own, [person.accountKey!])) return null;
      seen = { pin: approve(seen.pin!), change: 'changed' };
    }
    if (seen.pin !== undefined) {
      met.pins.set(person.id, seen.pin);
      await store.savePin(person.id, person.id === self.userId || direct === undefined ? seen.pin : { ...seen.pin, chat: direct });
    }
    if (seen.change === 'blocked') met.blocked.push(person.id);
    else if (seen.change === 'changed') met.changed.push(person.id);
  }
  return met;
}

/** The start again that came after the number this device held, with whose device made it; undefined: none did. */
export function restartSince(now: Pick<ServerChat, 'restart' | 'people'>, held: number): Restarted | undefined {
  const at = now.restart;
  if (at == null || at.number <= held) return undefined;
  return { number: at.number, by: now.people.find((p) => p.devices.some((d) => d.id === at.device))?.id };
}

/**
 * The welcome offered, joined with the package of the day or one this device has since replaced. Null: it is for none of them, or
 * it is an old one offered again, which only the last number this device held can tell (`floor`).
 */
export async function fromWelcome(chat: string, welcome: string, mine: mls.Package, accept: (leaf: Leaf) => boolean, floor: number,
  rules?: Rules): Promise<ClientState | null> {
  for (const held of [mine, ...mine.older ?? []]) {
    try {
      const joined = await mls.welcomed(chat, fromBase64(welcome), held, accept, rules);
      return mls.keyNumber(joined) > floor ? joined : null;
    } catch { /* not for this one */ }
  }
  return null;
}

/** A device to be added, with the key package it published. */
export interface Away { id: string; published: Bytes }

/** Those of these people's devices whose published package is theirs and may be sealed to, and which the group does not hold. */
export function addable(people: Person[], inGroup: mls.Member[], pins: Map<string, Pin>): Away[] {
  return people.flatMap((p) => p.devices
    .filter((d) => d.live && d.keyPackage != null && !inGroup.some((m) => m.deviceId === d.id))
    .flatMap((d) => {
      const published = fromBase64(d.keyPackage!);
      const leaf = mls.packageLeaf(published);
      return leaf !== null && leaf.userId === p.id && leaf.deviceId === d.id && current(leaf, p, pins.get(p.id)) ? [{ id: d.id, published }] : [];
    }));
}

/** A step adding these, without any the library refuses: one that is no good does not stop the message (E2E-71). */
export async function adding<T>(missing: Away[], step: (add: Bytes[]) => Promise<T>): Promise<{ next: T; added: string[] }> {
  const take = (add: Away[]) => step(add.map((a) => a.published));
  try {
    return { next: await take(missing), added: missing.map((a) => a.id) };
  } catch {
    const good: Away[] = [];
    for (const one of missing) try { await take([one]); good.push(one); } catch { /* left out */ }
    return { next: await take(good), added: good.map((a) => a.id) };
  }
}

/** What the server is sent for this device's step. */
export async function stepOf(next: ClientState, commit: Bytes | null, welcome: Bytes | null, added: string[], unusable: string[]): Promise<NewStep> {
  return {
    suite: mls.SUITE, commit: commit === null ? null : toBase64(commit), groupInfo: toBase64(await mls.groupInfo(next)),
    devices: mls.members(next).map((m) => m.deviceId), ...(welcome === null ? {} : { welcome: toBase64(welcome), added }),
    ...(unusable.length === 0 ? {} : { unusable }),
  };
}

export async function keepState(store: Pick<ChatStore, 'keep' | 'saveState'>, chat: string, next: ClientState): Promise<void> {
  await store.keep(chat, mls.keyNumber(next), await mls.contentKey(next, chat));
  await store.saveState(chat, mls.saveState(next));
}

async function sync({ server, store, self, mine, old }: Deps, chat: string): Promise<Sync> {
  const changed: string[] = [];
  /** The welcome already tried and not for this package (made for one it has since replaced). */
  let notMine = 0;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const saved = await store.state(chat);
    let state = saved === null ? null : mls.loadState(saved);
    /** The last state kept, by which keys offered in its place are judged. */
    let last = state;
    const now = await server.read(chat, state === null ? 0 : mls.keyNumber(state));
    if (await otherPerson(store, chat, self.userId, now.people) === null) return { state: 'refused', changed };

    const met = await meet(store, self, now.people, chat);
    if (met === null) return { state: 'refused', changed };
    const { pins } = met;
    changed.push(...met.changed);
    if (met.blocked.length > 0) return { state: 'blocked', people: met.blocked };

    const person = (id: string) => now.people.find((p) => p.id === id);
    /** A device a step brings in: certified under its person's key as pinned now. */
    const added = (leaf: Leaf) => vouchedBy(leaf, [pins.get(leaf.userId)?.key].filter((k) => k !== undefined));
    /** A device already in a group may be under a key since replaced; it is taken out before anything is sealed. */
    const present = (leaf: Leaf) => {
      const pin = pins.get(leaf.userId);
      return pin !== undefined && vouchedBy(leaf, [pin.key, ...pin.earlier, ...(person(leaf.userId)?.retiredKeys.map((k) => k.publicKey) ?? [])]);
    };
    const keep = (next: ClientState) => keepState(store, chat, next);
    /** Sends this device's step; kept only once the server has taken it. */
    const publish = async (next: ClientState, commit: Bytes | null, welcome: Bytes | null = null, added: string[] = [], unusable: string[] = []) => {
      if (!await server.step(chat, mls.keyNumber(next), await stepOf(next, commit, welcome, added, unusable))) return false;
      await keep(next);
      return true;
    };

    try {
      if (now.suite !== null && now.suite !== mls.SUITE) return { state: 'refused', changed };
      // A step this device cannot take, or a new start of the keys: it comes in again (E2E-89).
      let lost = false;
      if (state !== null && mls.active(state)) {
        for (const { commit, restart } of now.steps) {
          if (restart === true || commit === null) { lost = true; break; }
          // The commit's own new devices are checked as added ones: those not in the group before it. One since removed or
          // replaced may be under an earlier key (catching up on an old step): it is taken out before anything is sealed.
          const live = (leaf: Leaf) => person(leaf.userId)?.devices.some((d) => d.id === leaf.deviceId && d.live) === true;
          const before = new Set(mls.members(state).map((m) => m.deviceId));
          try {
            state = await mls.apply(state, fromBase64(commit), (leaf) => (before.has(leaf.deviceId) || !live(leaf) ? present(leaf) : added(leaf)));
          } catch { lost = true; break; }
          if (!mls.active(state)) break;
          await keep(state);
          last = state;
        }
      }
      // Not in the group, taken out of it, or unable to follow it: add itself, or make it.
      if (lost || state === null || !mls.active(state)) {
        const reached = last === null ? 0 : mls.keyNumber(last);
        const rules = last === null ? direct
          : inPlaceOf(direct, { extensions: last.groupContext.extensions, number: reached }, restartSince(now, reached));
        const offered = now.welcome;
        if (mine !== undefined && offered != null && offered.welcome !== null && offered.number > notMine) {
          const joined = await fromWelcome(chat, offered.welcome, mine, present, reached, rules);
          if (joined === null) notMine = offered.number;
          else { await keep(joined); attempt--; }
          continue;
        }
        if (now.groupInfo === null) {
          if (!await publish(await mls.create(self, chat, added), null)) continue;
        } else {
          const joined = await mls.join(self, chat, fromBase64(now.groupInfo), present, rules);
          if (mls.keyNumber(joined.state) <= reached) return { state: 'refused', changed };
          if (!await publish(joined.state, joined.commit)) continue;
        }
        continue;
      }
      // Behind still (more steps than one answer holds). An answer with no step brings this device no further: asking again would not end.
      if (mls.keyNumber(state) < now.number) {
        if (now.steps.length === 0) return { state: 'refused', changed };
        attempt--;
        continue;
      }

      const inGroup = mls.members(state);
      const gone = inGroup.filter((m) => !current(m, person(m.userId), pins.get(m.userId)));
      if (gone.some((m) => m.deviceId === self.deviceId)) return { state: 'refused', changed };
      // Devices that are away are added by their key packages, so they can read what is sealed from here on.
      const missing = addable(now.people, inGroup, pins);
      const away = now.people.flatMap((p) => p.devices.filter((d) => d.live && d.keyPackage != null && !inGroup.some((m) => m.deviceId === d.id)));
      if (gone.length > 0 || away.length > 0 || old?.(now.stepAt) === true) {
        const held = state;
        const { next, added: took } = await adding(missing, (add) => mls.step(held, gone.map((m) => m.index), add, (leaf) => added(leaf) || present(leaf)));
        const unusable = away.map((d) => d.id).filter((id) => !took.includes(id));
        if (!await publish(next.state, next.commit, next.welcome, took, unusable)) continue;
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
