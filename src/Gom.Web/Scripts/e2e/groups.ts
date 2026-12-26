/**
 * A group's keys as the page sees them (docs/encryption.md §4): which groups are sealed, where this device stands with each, who
 * waits to be let in, who the keys are for with their safety numbers, and the lines that say what changed. The keys themselves are
 * session.ts and group.ts.
 */
import type { Api, Conversation, GroupMember, Result } from '../api.js';
import type { SealedChats } from '../chat/sealed.js';
import { limits } from '../limits.js';
import type { Box } from '../keys/store.js';
import { groupWords } from '../strings/groups.js';
import type { GroupSync, Note } from './group.js';
import type { Again } from './restart.js';
import { drawBar, drawMembers, type Words } from './groupviews.js';
import type { About, GroupPort, Session } from './session.js';
import type { Person } from './trust.js';

export interface Member { id: string; name: string; friend: boolean }
export type Row = Member & About;
/** `people`: those the keys are for, beside this person; while a changed key waits, whose. */
export interface GroupView {
  standing: 'ready' | 'unlisted' | 'devices' | 'blocked' | 'stuck'; waiting: Member[]; people: Row[];
  /** The keys can be started again from here; `direct`: a one-to-one chat's. */
  again?: Again; direct?: true;
}
/** A line of a thread, from key number `number` on. */
type Line = { number: number } & ({ by: string; added: string[] } | { madeFor: string[] } | { changed: string }
  | { restartedBy: string } | { leftOut: string[] });

/** The groups this device has keys of, or has seen to have them. */
const SEALED = 'groups';
const linesName = (chat: string) => `notes:${chat}`;
/** No steps are wanted, only the number and the people. */
const PEOPLE_ONLY = 0x7fffffff;

export function createGroups(deps: {
  api: Pick<Api, 'chatKeys' | 'groupMembers' | 'conversations'>; box: Box; userId: string; deviceId: string; words: Words;
}) {
  const { api, box, userId, deviceId } = deps;
  let session: Session;
  let changed = () => undefined as void;
  let shown = '';
  const kinds = new Map<string, Conversation['kind']>();
  const sealed = new Set<string>();
  const views = new Map<string, GroupView>();
  const members = new Map<string, GroupMember[]>();
  const lines = new Map<string, Line[]>();
  const loaded = new Map<string, Promise<void>>();
  const ready = box.get<string[]>(SEALED).then((chats) => { for (const chat of chats ?? []) sealed.add(chat); }, () => undefined);

  const load = (chat: string): Promise<void> => {
    let now = loaded.get(chat);
    if (now === undefined) {
      now = box.get<Line[]>(linesName(chat)).then((kept) => { lines.set(chat, kept ?? []); });
      loaded.set(chat, now);
    }
    return now;
  };

  async function seal(chat: string): Promise<void> {
    await ready;
    if (sealed.has(chat)) return;
    sealed.add(chat);
    await box.put(SEALED, [...sealed]);
    changed();
  }

  /** The group's members as the server names them now; without an answer, as it last did. */
  async function named(chat: string): Promise<(id: string) => Member> {
    const answer = await api.groupMembers(chat);
    if (answer.ok) members.set(chat, answer.data);
    return (id) => {
      const m = members.get(chat)?.find((x) => x.id === id);
      return { id, name: m?.displayName ?? groupWords().someone, friend: m?.isFriend === true };
    };
  }

  async function add(chat: string, line: Line): Promise<void> {
    await load(chat);
    const kept = lines.get(chat)!;
    if (kept.some((k) => JSON.stringify(k) === JSON.stringify(line))) return;
    kept.push(line);
    await box.put(linesName(chat), kept);
    changed();
  }

  const port: GroupPort = {
    async is(chat) {
      if (!kinds.has(chat)) await api.conversations().then((r) => { if (r.ok) for (const c of r.data) kinds.set(c.id, c.kind); });
      return kinds.get(chat) === 'group';
    },
    async note(chat, note: Note) {
      await seal(chat);
      const name = await named(chat);
      const names = note.added.map((id) => name(id).name);
      if (note.left !== undefined) {
        await add(chat, { number: note.number, restartedBy: name(note.by).name });
        if (note.left.length > 0) await add(chat, { number: note.number, leftOut: note.left.map((id) => name(id).name) });
        return;
      }
      await add(chat, note.first ? { number: note.number, madeFor: names } : { number: note.number, by: name(note.by).name, added: names });
    },
    async synced(chat, result: GroupSync, people: Person[]) {
      const others = people.filter((p) => p.id !== userId);
      const name = await named(chat);
      const rows = (who: string[]) => Promise.all(who.map(async (id) => ({ ...name(id), ...await session.about(id) })));
      if (result.state === 'ready') {
        await seal(chat);
        for (const id of result.changed) if (id !== userId) await add(chat, { number: result.number, changed: name(id).name });
        views.set(chat, {
          standing: 'ready', waiting: others.filter((p) => !result.list.people.has(p.id)).map((p) => name(p.id)),
          people: await rows(others.filter((p) => result.list.people.has(p.id)).map((p) => p.id)),
        });
      } else if (result.state === 'blocked') views.set(chat, { standing: 'blocked', waiting: [], people: await rows(result.people) });
      else views.set(chat, { standing: result.state === 'refused' ? 'stuck' : result.why, waiting: [], people: [], ...(result.again === undefined ? {} : { again: result.again }) });
      changed();
    },
    direct(chat, stuck) {
      if (stuck) views.set(chat, { standing: 'stuck', waiting: [], people: [], again: 'listed', direct: true });
      else if (!views.delete(chat)) return;
      changed();
    },
  };

  /** The people the server has in a group that has keys; null for one without any, or with no answer. */
  async function keyed(chat: string): Promise<string[] | null> {
    await ready;
    const read = await api.chatKeys(chat, PEOPLE_ONLY);
    if (!read.ok || (read.data.number === 0 && !sealed.has(chat))) return null;
    await seal(chat);
    return read.data.people.map((p) => p.id);
  }

  /** Where this device stands, again: what the server or the network does not answer is left as it was. */
  async function refresh(chat: string): Promise<void> {
    await load(chat);
    changed();
    if (await port.is(chat) ? await keyed(chat) !== null : views.has(chat)) await session.sync(chat);
  }
  const later = (run: Promise<unknown>) => void run.catch(() => undefined);

  /** A group this person is no longer in: its keys leave this device. */
  async function forget(chat: string): Promise<void> {
    await Promise.all([box.drop(`key:${chat}:`), box.drop(`state:${deviceId}:${chat}`), box.drop(`rev:${chat}:`), box.drop(linesName(chat))]);
    sealed.delete(chat);
    for (const map of [views, members, lines, loaded, kinds]) map.delete(chat);
    await box.put(SEALED, [...sealed]);
  }

  /** Each conversation list: a sealed group missing from it is asked after, and forgotten once the server says it is not ours. */
  async function listed(chats: Conversation[]): Promise<void> {
    await ready;
    for (const c of chats) {
      kinds.set(c.id, c.kind);
      if (c.kind === 'group' && c.lastMessage?.sealed) await seal(c.id);
    }
    for (const chat of [...sealed]) {
      if (chats.some((c) => c.id === chat)) continue;
      const read = await api.chatKeys(chat, PEOPLE_ONLY);
      if (!read.ok && read.status === 404) await forget(chat);
    }
  }

  const act = (chat: string) => ({
    letIn: async (id: string) => { await session.sync(chat, [id]); },
    restart: async () => { await session.restart(chat); },
    verify: async (id: string, number: string | null) => { await session.mark(id, number); await session.sync(chat); },
    approve: async (id: string, number: string) => { await session.take(id, number); await session.sync(chat); },
  });

  const chats: SealedChats = {
    open(chat) { shown = chat; return refresh(chat).catch(() => undefined); },
    listen(then) { changed = then; },
    isSealed: (chat) => sealed.has(chat),
    blocked: (chat) => (views.get(chat)?.standing ?? 'ready') !== 'ready',
    lines(chat, messages, whole) {
      const words = groupWords();
      const out = new Map<string, string[]>();
      const before = (id: string, line: string) => out.set(id, [...out.get(id) ?? [], line]);
      // At the top of what is loaded there may be more above, so nothing is said to start there.
      const startsAt = (number: number) => {
        const at = messages.findIndex((m) => m.sealed && m.sealed.keyNumber >= number);
        return at === 0 && !whole ? null : at < 0 ? '' : messages[at]!.id;
      };
      const first = messages.some((m) => m.sealed) ? startsAt(1) : null;
      if (first !== null) before(first, words.encryptedFromHere);
      for (const line of [...lines.get(chat) ?? []].sort((a, b) => a.number - b.number)) {
        const at = startsAt(line.number);
        if (at !== null) before(at, 'madeFor' in line ? words.keysFor(line.madeFor.join(', '))
          : 'changed' in line ? deps.words.keyChanged(line.changed) : 'restartedBy' in line ? words.keysRestarted(line.restartedBy)
          : 'leftOut' in line ? words.keysLeftOut(line.leftOut.join(', ')) : words.added(line.by, line.added.join(', ')));
      }
      return out;
    },
    draw(into, chat, part) {
      const view = views.get(chat);
      const does = act(chat);
      (part === 'bar' ? drawBar : drawMembers)(into, view, {
        words: deps.words, most: limits().devicesPerPerson,
        letIn: (id) => later(does.letIn(id)), restart: () => later(does.restart()), verify: (id, number) => later(does.verify(id, number)), approve: (id, number) => later(does.approve(id, number)),
      });
    },
  };

  return {
    port, chats, listed,
    /** A member's name, in a group; undefined in any other chat. */
    async nameOf(chat: string, id: string): Promise<string | undefined> {
      return await port.is(chat) ? (await named(chat))(id).name : undefined;
    },
    use(of: Session) { session = of; },
    /** Whether this group has keys: one seen to have them is not asked about again. */
    async hasKeys(chat: string): Promise<boolean> {
      await ready;
      return sealed.has(chat) || await keyed(chat) !== null;
    },
    /** The server says who is in what has changed, a step has been made, or the line came back. */
    again(chat?: string) { if (shown !== '' && (chat === undefined || chat === shown)) later(refresh(shown)); },
    /** A member's own act of adding or approving someone lists them at once; a step that fails leaves them waiting (E2E-83). */
    async acting<T>(chat: string, run: () => Promise<Result<T>>): Promise<Result<T>> {
      const before = await keyed(chat).catch(() => null);
      const done = await run();
      if (before === null || !done.ok) return done;
      try {
        const fresh = (await keyed(chat) ?? []).filter((id) => !before.includes(id));
        if (fresh.length > 0) await session.sync(chat, fresh);
      } catch { /* they show as waiting */ }
      return done;
    },
  };
}

export type Groups = ReturnType<typeof createGroups>;
