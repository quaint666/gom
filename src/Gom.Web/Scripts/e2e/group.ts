/**
 * Bringing this device up to a group's newest keys (docs/encryption.md §4). As chat.ts does for a one-to-one chat, with what a
 * group adds: its signed member list, who is waiting to be listed, which devices should be in it, and Gom's checks of every
 * change. groups.ts is what the page sees of it.
 */
import type { ClientState } from 'ts-mls';
import { fromBase64, toBase64, type Bytes } from '../keys/crypto.js';
import { adding, addable, fromWelcome, keepState, meet, oneAtATime, restartSince, stepOf, Unanswered, type ChatStore, type NewStep, type Old, type ServerChat } from './chat.js';
import { encodeList, type MemberList } from './list.js';
import * as mls from './mls.js';
import { group, inPlaceOf, listOf, type Known, type Rules } from './rules.js';
import { restartable, type Again } from './restart.js';
import { current, vouchedBy, type Leaf, type Person, type PublicDevice } from './trust.js';

/** A member of a group as the server describes them: `wanted` marks the devices its keys should hold. */
export type GroupPerson = Omit<Person, 'lacks' | 'devices'> & { devices: (PublicDevice & { wanted: boolean })[] };
export interface ServerGroup extends Omit<ServerChat, 'people'> {
  /** The first key number this member is given steps from: more than 1 for one who came in later. */
  from: number;
  /** A step is needed before anything is sealed. */
  stale: boolean;
  people: GroupPerson[];
}
export interface GroupStep extends NewStep { people: string[] }
export interface GroupServer {
  read(chat: string, after: number): Promise<ServerGroup>;
  /** False: another device's step got there first. */
  step(chat: string, number: number, step: GroupStep): Promise<boolean>;
}
export interface GroupDeps {
  server: GroupServer;
  store: Pick<ChatStore, 'state' | 'saveState' | 'keep' | 'pin' | 'savePin'>;
  self: mls.Self;
  mine?: mls.Package;
  /** Whether a step made then is too old to seal under (E2E-88). */
  old?: Old | undefined;
  /** Members this device's person lets in: listed, from the key this step makes (E2E-83). */
  letIn?: string[] | undefined;
  /** A change to who the keys are for that this device made or checked (E2E-90, E2E-81). */
  note?(note: Note): Promise<void>;
}
/**
 * From key number `number` on: `by` added these to the group's keys, or, with `first`, made the first keys for them, or, with
 * `left`, started the keys again, leaving these members out.
 */
export interface Note { number: number; by: string; added: string[]; first?: true; left?: string[] }
export const newlyListed = (before: MemberList, after: MemberList) => [...after.people.keys()].filter((id) => !before.people.has(id));

/**
 * As a one-to-one chat's `Sync`, and `waiting`: this device may not come in yet, because its person is not listed with the key it
 * holds (`unlisted`) or has as many devices in the keys as one person may (`devices`). `madeFor`: this device made the group's
 * first keys, for these people. `again`: the keys may be started again from here (E2E-89).
 */
export type GroupSync =
  | { state: 'ready'; number: number; key: Bytes; changed: string[]; list: MemberList; madeFor?: string[] }
  | { state: 'blocked'; people: string[] }
  | { state: 'waiting'; why: 'unlisted' | 'devices'; again?: Again }
  | { state: 'refused'; changed: string[]; again?: Again };

/** The most devices one step adds. */
export const MAX_ADDS = 25;
/** Steps another device may win in a row before this one stops for now. */
const TRIES = 4;
/** Whether a device may be in the group is judged on the whole of what a step or group brings, by the rules. */
const any = () => true;

export const syncGroup = (deps: GroupDeps, chat: string): Promise<GroupSync> => oneAtATime(chat, async () => {
  const result = await sync(deps, chat);
  const stuck = result.state === 'refused' || (result.state === 'waiting' && result.why === 'unlisted');
  if (!stuck) return result;
  const again = await restartable(deps, chat);
  // One who only waits is offered a new start where nobody listed is left to let them in.
  return again === undefined || (result.state === 'waiting' && again.how !== 'trusting') ? result : { ...result, again: again.how };
});

async function sync({ server, store, self, mine, old, letIn, note }: GroupDeps, chat: string): Promise<GroupSync> {
  const changed: string[] = [];
  const own: Leaf = { userId: self.userId, deviceId: self.deviceId, publicKey: self.devicePublic, certificate: self.certificate };
  /** Listed, and under the account key this device holds. */
  const listsMe = (list: MemberList) => {
    const key = list.people.get(self.userId)?.key;
    return key != null && vouchedBy(own, [key]);
  };
  let notMine = 0;
  let madeFor: string[] | undefined;

  for (let attempt = 0; attempt < TRIES; attempt++) {
    const saved = await store.state(chat);
    const held = saved === null ? null : mls.loadState(saved);
    /** The number this device last held: nothing it joins may be from before it. */
    const floor = held === null ? 0 : mls.keyNumber(held);
    /** The last state kept, by which keys offered in its place are judged. */
    let last = held;
    const now = await server.read(chat, floor);
    const met = await meet(store, self, now.people);
    if (met === null) return { state: 'refused', changed };
    changed.push(...met.changed);
    const { pins, blocked } = met;
    const member = (id: string) => now.people.find((p) => p.id === id);
    const replaced = (id: string) => member(id)?.retiredKeys.map((k) => k.publicKey) ?? [];
    const known: Known = {
      keys: (id) => {
        const person = member(id);
        if (person === undefined) return null;
        const pin = pins.get(id);
        return [person.accountKey, ...replaced(id), pin?.key, pin?.waiting, ...pin?.earlier ?? []].filter((key) => key != null);
      },
      earlier: (id) => [pins.get(id)?.key, ...pins.get(id)?.earlier ?? [], ...replaced(id)].filter((key) => key !== undefined),
    };
    const rules: Rules = group(known);
    const keep = (next: ClientState) => keepState(store, chat, next);
    /** Sends this device's step; kept only once the server has taken it. */
    const publish = async (next: ClientState, commit: Bytes | null, people: string[], welcome: Bytes | null = null, added: string[] = [], unusable: string[] = []) => {
      const step = await stepOf(next, commit, welcome, added, unusable);
      const devices = mls.members(next).filter((m) => people.includes(m.userId)).map((m) => m.deviceId);
      if (!await server.step(chat, mls.keyNumber(next), { ...step, devices, people })) return false;
      await keep(next);
      return true;
    };

    try {
      if (now.suite !== null && now.suite !== mls.SUITE) return { state: 'refused', changed };
      // Left and came in again: what it held is of no use to follow, only to know how far it had got.
      let state = held !== null && floor >= now.from - 1 ? held : null;
      // A step this device cannot take, or a new start of the keys: it comes in again (E2E-89).
      let lost = false;
      if (state !== null && mls.active(state)) {
        for (const { commit, restart } of now.steps) {
          if (restart === true || commit === null) { lost = true; break; }
          const before = listOf(state.groupContext.extensions);
          let by: string | undefined;
          try {
            state = await mls.apply(state, fromBase64(commit), any, { offered: rules.offered, step: (change) => { rules.step(change); by = change.committer?.userId; } });
          } catch { lost = true; break; }
          if (!mls.active(state)) break;
          await keep(state);
          last = state;
          const added = newlyListed(before, listOf(state.groupContext.extensions));
          if (by !== undefined && added.length > 0) await note?.({ number: mls.keyNumber(state), by, added });
        }
      }

      if (lost || state === null || !mls.active(state)) {
        // What was held before this person left is nothing to compare with.
        const mineStill = last !== null && floor >= now.from - 1 ? last : null;
        const reached = last === null ? 0 : mls.keyNumber(last);
        const restart = restartSince(now, reached);
        const judged = mineStill === null ? rules
          : inPlaceOf(rules, { extensions: mineStill.groupContext.extensions, number: reached }, restart, true);
        /** A new start come into is said, with who it left out. */
        const came = async (next: ClientState) => {
          if (restart === undefined || mineStill === null) return;
          const list = listOf(next.groupContext.extensions);
          const left = [...listOf(mineStill.groupContext.extensions).people.keys()].filter((id) => !list.people.has(id) && member(id) !== undefined);
          await note?.({ number: restart.number, by: restart.by ?? '', added: [], left });
        };
        const offered = now.welcome;
        if (mine !== undefined && offered?.welcome != null && offered.number > notMine) {
          const joined = await fromWelcome(chat, offered.welcome, mine, any, reached, judged);
          if (joined === null) notMine = offered.number;
          else { await keep(joined); await came(joined); attempt--; }
          continue;
        }
        // Joining or making a group is a step of this device's own, and nothing is sealed to a key that waits.
        if (blocked.length > 0) return { state: 'blocked', people: blocked };
        if (now.groupInfo === null) {
          // It had keys, so a server saying there are none is not believed.
          if (held !== null) return { state: 'refused', changed };
          const list: MemberList = { base: 0, people: new Map(now.people.map((p) => [p.id, { key: pins.get(p.id)?.key ?? null, first: 1 }])) };
          if (!listsMe(list)) return { state: 'refused', changed };
          const people = [...list.people.keys()];
          if (await publish(await mls.create(self, chat, any, encodeList(list)), null, people)) {
            madeFor = people;
            await note?.({ number: 1, by: self.userId, added: people, first: true });
          }
          continue;
        }
        const info = fromBase64(now.groupInfo);
        const list = listOf(mls.infoExtensions(chat, info));
        if (!listsMe(list)) return { state: 'waiting', why: 'unlisted' };
        if (member(self.userId)?.devices.find((d) => d.id === self.deviceId)?.wanted === false) return { state: 'waiting', why: 'devices' };
        const joined = await mls.join(self, chat, info, any, judged);
        if (mls.keyNumber(joined.state) <= reached) return { state: 'refused', changed };
        // To the server, a device already in the keys steps as a member, who lists nobody that has gone.
        if (await publish(joined.state, joined.commit, [...list.people.keys()].filter((id) => !joined.resync || member(id) !== undefined))) await came(joined.state);
        continue;
      }
      // Behind still (more steps than one answer holds); with none that moved it on, the server's number is not to be followed.
      if (mls.keyNumber(state) < now.number) {
        if (mls.keyNumber(state) === floor) return { state: 'refused', changed };
        attempt--;
        continue;
      }
      if (blocked.length > 0) return { state: 'blocked', people: blocked };

      let list = listOf(state.groupContext.extensions);
      // Who has gone is taken off; a member's key is written as pinned here, from none or in place of the one before.
      const wanted: MemberList = {
        base: list.base,
        people: new Map([...list.people].filter(([id]) => member(id) !== undefined)
          .map(([id, entry]) => [id, { ...entry, key: pins.get(id)?.key ?? entry.key }])),
      };
      // Who a member lets in is listed from the number this step will make.
      for (const id of letIn ?? []) {
        if (member(id) !== undefined && !wanted.people.has(id)) wanted.people.set(id, { key: pins.get(id)?.key ?? null, first: mls.keyNumber(state) + 1 });
      }
      const inGroup = mls.members(state);
      const unsafe = inGroup.filter((m) => !wanted.people.has(m.userId) || !current(m, member(m.userId), pins.get(m.userId)));
      if (unsafe.some((m) => m.deviceId === self.deviceId)) return { state: 'refused', changed };
      // Unused or past the limit: taken out by the next step, which they are no reason to make (E2E-87).
      const unused = inGroup.filter((m) => !unsafe.includes(m) && m.deviceId !== self.deviceId
        && member(m.userId)?.devices.find((d) => d.id === m.deviceId)?.wanted === false);
      const listed = now.people.filter((p) => wanted.people.has(p.id)).map((p) => ({ ...p, devices: p.devices.filter((d) => d.wanted) }));
      const missing = addable(listed, inGroup, pins);
      const bytes = encodeList(wanted);
      const rewrite = toBase64(bytes) !== toBase64(encodeList(list));
      if (now.stale || unsafe.length > 0 || rewrite || missing.length > 0 || old?.(now.stepAt) === true) {
        const from = state;
        const batch = missing.slice(0, MAX_ADDS);
        const { next, added } = await adding(batch, (add) => mls.step(from, [...unsafe, ...unused].map((m) => m.index), add, any, rewrite ? bytes : undefined));
        // Packages that are not their device's, or that the library refused: the server drops them.
        const unusable = listed.flatMap((p) => p.devices)
          .filter((d) => d.live && d.keyPackage != null && !inGroup.some((m) => m.deviceId === d.id))
          .map((d) => d.id).filter((id) => !missing.some((m) => m.id === id) || (batch.some((m) => m.id === id) && !added.includes(id)));
        if (!await publish(next.state, next.commit, [...wanted.people.keys()], next.welcome, added, unusable)) continue;
        state = next.state;
        const entered = newlyListed(list, wanted);
        if (entered.length > 0) await note?.({ number: mls.keyNumber(state), by: self.userId, added: entered });
        list = wanted;
        // The rest go in the next step, which is not a try lost.
        if (missing.length > batch.length && added.length > 0) { attempt--; continue; }
      }
      return {
        state: 'ready', number: mls.keyNumber(state), key: await mls.contentKey(state, chat), changed: [...new Set(changed)], list,
        ...(madeFor === undefined ? {} : { madeFor }),
      };
    } catch (e) {
      // The server or the network not answering judges nothing: the caller tries again.
      if (e instanceof Unanswered) throw e;
      // A step or group that does not check out: nothing of it is kept, and nothing is sealed.
      return { state: 'refused', changed };
    }
  }
  return { state: 'refused', changed };
}
