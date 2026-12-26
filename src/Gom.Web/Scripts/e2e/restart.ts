/**
 * Starting a chat's keys again when nothing can follow them (docs/encryption.md §4, E2E-89): a new group of this device alone,
 * whose numbers carry on from the old one. The ordinary steps that follow add the others.
 */
import type { ClientState } from 'ts-mls';
import { fromBase64 } from '../keys/crypto.js';
import { keepState, meet, oneAtATime, otherPerson, stepOf, type Deps } from './chat.js';
import type { GroupDeps, ServerGroup } from './group.js';
import { encodeList, type MemberList } from './list.js';
import * as mls from './mls.js';
import { listOf } from './rules.js';

/** `listed`: as someone the list holds. `trusting`: nobody it held is left, so the server's members are taken as they are. */
export type Again = 'listed' | 'trusting';
const any = () => true;

/** The list this device goes by: the one it last held, else what the newest group information says, where that can be read. */
function lastList(held: ClientState | null, now: ServerGroup, chat: string): MemberList | null {
  try {
    if (held !== null && mls.keyNumber(held) >= now.from - 1) return listOf(held.groupContext.extensions);
    return now.groupInfo === null ? null : listOf(mls.infoExtensions(chat, fromBase64(now.groupInfo)));
  } catch {
    return null;
  }
}

/** Whether this device's person may start a group's keys again, with what is needed to; undefined: they may not. */
export async function restartable({ server, store, self }: Pick<GroupDeps, 'server' | 'store' | 'self'>, chat: string) {
  const saved = await store.state(chat);
  const held = saved === null ? null : mls.loadState(saved);
  const now = await server.read(chat, held === null ? 0 : mls.keyNumber(held));
  const list = now.number === 0 ? null : lastList(held, now, chat);
  if (list === null) return undefined;
  const left = [...list.people.keys()].some((id) => now.people.some((p) => p.id === id));
  if (left && !list.people.has(self.userId)) return undefined;
  return { how: (left ? 'listed' : 'trusting') as Again, now, list };
}

/** A group's new start, sent. Nothing is kept unless the server takes it; another device's getting there first is as good. */
export const restartGroup = (deps: Pick<GroupDeps, 'server' | 'store' | 'self' | 'note'>, chat: string): Promise<void> => oneAtATime(chat, async () => {
  const { server, store, self, note } = deps;
  const may = await restartable(deps, chat);
  if (may === undefined) return;
  const { how, now, list } = may;
  const met = await meet(store, self, now.people);
  if (met === null || met.blocked.length > 0) return;
  const number = now.number + 1;
  const people: MemberList['people'] = new Map(now.people.flatMap((p) => {
    const was = list.people.get(p.id);
    if (how === 'listed' && was === undefined) return [];
    return [[p.id, { key: met.pins.get(p.id)?.key ?? was?.key ?? null, first: how === 'listed' ? was!.first : number }] as const];
  }));
  const next = await mls.create(self, chat, any, encodeList({ base: now.number, people }));
  const step = await stepOf(next, null, null, [], []);
  if (!await server.step(chat, number, { ...step, restart: true, people: [...people.keys()] })) return;
  await keepState(store, chat, next);
  const left = [...list.people.keys()].filter((id) => !people.has(id) && now.people.some((p) => p.id === id));
  await note?.({ number, by: self.userId, added: [], left });
});

/** A one-to-one chat's, which either of its two may send. */
export const restartDirect = ({ server, store, self }: Deps, chat: string): Promise<void> => oneAtATime(chat, async () => {
  const saved = await store.state(chat);
  const now = await server.read(chat, saved === null ? 0 : mls.keyNumber(mls.loadState(saved)));
  if (now.number === 0 || await otherPerson(store, chat, self.userId, now.people) === null) return;
  const met = await meet(store, self, now.people, chat);
  if (met === null || met.blocked.length > 0) return;
  const next = await mls.create(self, chat, any, encodeList({ base: now.number, people: new Map() }));
  if (await server.step(chat, now.number + 1, { ...await stepOf(next, null, null, [], []), restart: true })) await keepState(store, chat, next);
});
