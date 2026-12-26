/** Pages of a group's members over a server that judges steps: the wrapped `Api` and what groups.ts draws. */
import { vi } from 'vitest';
import type { Api, ChatMessage, Conversation, GroupMember, Mentioned, Sealed } from '../Scripts/api.js';
import { createGroups } from '../Scripts/e2e/groups.js';
import { wrap } from '../Scripts/e2e/page.js';
import { createSession, type SessionApi } from '../Scripts/e2e/session.js';
import { certify, fromBase64, newIdentity, toBase64, type Identity } from '../Scripts/keys/crypto.js';
import { say } from '../Scripts/say.js';
import { chat, msg } from './chat-harness.js';
import { box, CHAT, sessionApi } from './e2e-harness.js';
import { ALICE, BOB, CAROL, Group } from './e2e-group-harness.js';
import { ok } from './helpers.js';

export const NAMES: Record<string, string> = { [ALICE]: 'An', [BOB]: 'Bình', [CAROL]: 'Chi' };
export const DAY = 24 * 60 * 60 * 1000, NOW = Date.parse('2026-12-26T00:00:00Z');

/** One server with a group on it, and pages of its members' devices. */
export function world() {
  const group = new Group();
  const stored: ChatMessage[] = [];
  const readable: string[] = [];
  const friends = new Set<string>();
  const backups = new Map<string, Map<string, { number: number; sealed: string }[]>>();
  const out = new Set<string>();   // members the server has removed
  /** Uploads, and readable files of the group's history, by id. */
  const held = new Map<string, Uint8Array<ArrayBuffer>>();

  /** A page of a new device of this person, who is a member. */
  async function page(id: string, opts: { member?: boolean; locked?: boolean } = {}) {
    const existing = owners.has(id);
    const who = existing ? owners.get(id)! : group.person(id, opts.member ?? true);
    owners.set(id, who);
    if (!backupKeys.has(id)) backupKeys.set(id, newIdentity().backupKey);
    if (existing && opts.member !== false && !group.members.has(id)) group.join(id);
    const fresh = newIdentity();
    const identity: Identity = { ...fresh, accountSecret: who.accountSecret, accountPublic: fromBase64(who.accountKey), backupKey: backupKeys.get(id)! };
    const certificate = certify(who.accountSecret, id, identity.deviceId, identity.devicePublic);
    group.accounts.people.get(id)!.devices.push({ id: identity.deviceId, publicKey: toBase64(identity.devicePublic), certificate: toBase64(certificate), live: true });
    const backup = backups.get(id) ?? new Map();
    backups.set(id, backup);
    group.accounts.backups.set(id, backup);
    const members = (): GroupMember[] => [...group.members.keys()].map((m) => ({ id: m, displayName: NAMES[m]!, isMe: m === id, isFriend: friends.has(m), gomId: null, request: 'none', role: 'member' }));
    const list = (): Conversation[] => out.has(id) ? [] : [{ ...chat(CHAT, 'Nhà', stored.length === 0 ? {} : { lastMessage: { seq: stored.length, body: '', createdAt: stored.at(-1)!.createdAt, sender: stored.at(-1)!.sender, clientId: stored.at(-1)!.clientId, sealed: stored.at(-1)!.sealed! } }), kind: 'group' }];
    const api = {
      ...sessionApi(group.accounts, backup, { device: identity.deviceId, person: id }),
      chatKeys: async (_c: string, after: number) => out.has(id) ? { ok: false as const, status: 404, error: 'not_found' as const } : ok(group.read(after, identity.deviceId)),
      chatStep: async (_c: string, number: number, step: never) => group.step(number, step, identity.deviceId) ? ok(undefined) : { ok: false as const, status: 409, error: 'step_taken' as const },
      groupMembers: async () => ok(members()),
      me: async () => ok({ id, displayName: NAMES[id]! }),
      formerKeys: async () => ok({ former: group.former() }),
      search: vi.fn(async () => ok({ results: [], reached: null })),
      conversations: async () => ok(list()),
      history: async () => ok({ messages: structuredClone(stored), hasMore: false, lastSeq: stored.length }),
      // The real server takes nothing readable once a group has keys.
      send: vi.fn(async (_c: string, _id: string, body: string) => {
        if (group.chat !== null) return { ok: false as const, status: 409, error: 'chat_encrypted' as const };
        readable.push(body);
        return ok(msg(1, 'mom', body, undefined, CHAT));
      }),
      sendSealed: async (_c: string, clientId: string, sent: Omit<Sealed, 'device'>, _reply?: string, attachments?: string[], mentioned?: Mentioned) => {
        const message: ChatMessage = { ...msg(stored.length + 1, 'mom', '', undefined, CHAT), clientId, sender: { id, displayName: NAMES[id]! }, sealed: { ...sent, device: identity.deviceId, replyTo: null }, ...mentioned };
        if (attachments) message.attachments = attachments.map((a) => ({ id: a, kind: 'file' as const, name: '', size: 32, width: null, height: null }));
        stored.push(message);
        return ok(structuredClone(message));
      },
      // As the server does: sealed only where there are keys, readable only where there are none.
      edit: vi.fn(async (_c: string, message: string, said: string | Omit<Sealed, 'device'>, _mentions?: string[], _all?: boolean) => {
        if ((typeof said !== 'string') !== (group.chat !== null)) return { ok: false as const, status: 400, error: 'not_editable' as const };
        const m = stored.find((x) => x.id === message);
        if (m !== undefined && typeof said !== 'string') m.sealed = { ...said, device: identity.deviceId, replyTo: null };
        return ok(undefined);
      }),
      react: vi.fn(async (_c: string, message: string, emoji: string | { keyNumber: number; sealed: string; signature: string }) => {
        if ((typeof emoji !== 'string') !== (group.chat !== null)) return { ok: false as const, status: 409, error: 'chat_encrypted' as const };
        const m = stored.find((x) => x.id === message);
        if (m !== undefined && typeof emoji !== 'string') m.sealedReactions = [{ user: { id, displayName: NAMES[id]! }, device: identity.deviceId, ...emoji }];
        return ok(undefined);
      }),
      uploadSealed: vi.fn(async (_c: string, kind: 'file', sealed: Blob) => {
        if (group.chat === null) return { ok: false as const, status: 409, error: 'invalid_attachment' as const };
        const up = `77777777-7777-4777-8777-${String(held.size).padStart(12, '0')}`;
        held.set(up, new Uint8Array(await sealed.arrayBuffer()));
        return ok({ id: up, kind, name: '', size: sealed.size, width: null, height: null });
      }),
      sealedBytes: async (file: string) => ok(held.get(file)!),
      copyAttachment: vi.fn(async (_c: string, from: string) => group.chat !== null ? { ok: false as const, status: 409, error: 'chat_encrypted' as const }
        : ok({ id: `copy-${from}`, kind: 'file' as const, name: 'a', size: 1, width: null, height: null })),
      sendSticker: vi.fn(async () => ok(msg(1, 'mom', '', undefined, CHAT))),
      addMember: async (_c: string, gomId: string) => { group.join(gomId); return ok(undefined); },
    };
    const kept = box();
    const words = { safety: say.safety, keyChanged: say.chat.keyChanged, cancel: say.common.cancel };
    const groups = createGroups({ api: api as unknown as Api, box: kept, userId: id, deviceId: identity.deviceId, words });
    const given: (string | undefined)[] = [];
    const session = createSession({ api: api as unknown as SessionApi, identity, userId: id, box: kept, groups: groups.port, now: () => NOW,
      given: async (at, person) => { given.push(await groups.nameOf(at, person)); } });
    groups.use(session);
    await session.start();
    const wrapped = wrap(api as unknown as Api, opts.locked ? null : session, 'không mở được', undefined, undefined, opts.locked ? undefined : groups);
    const bar = document.createElement('div'), people = document.createElement('div');
    const redraw = () => { groups.chats.draw(bar, CHAT, 'bar'); groups.chats.draw(people, CHAT, 'members'); };
    groups.chats.listen(redraw);
    return {
      id, ...wrapped, plain: api, kept, groups, session, bar, people, identity, given,
      async open() { await groups.chats.open(CHAT); redraw(); },
      say: (words_: string) => wrapped.api.send(CHAT, newIdentity().deviceId, words_),
      thread: async () => (await wrapped.api.history(CHAT, undefined) as { data: { messages: ChatMessage[] } }).data.messages,
      lines: async () => [...groups.chats.lines(CHAT, await (async () => stored)(), true).values()].flat(),
      tap(where: HTMLElement, what: string) { where.querySelector<HTMLButtonElement>(what)!.click(); },
    };
  }
  const owners = new Map<string, ReturnType<Group['person']>>();
  const backupKeys = new Map<string, Identity['backupKey']>();
  return { group, stored, readable, held, friends, out, page };
}

export function pageDefaults(): void {
  document.documentElement.lang = 'vi';
  URL.createObjectURL = (blob: Blob) => `blob:${blob.type}:${blob.size}`;
}

/** An and Bình, with the group's keys made by An's first words. */
export async function two() {
  const w = world();
  const [a, b] = [await w.page(ALICE), await w.page(BOB)];
  await a.say('chào cả nhà');
  await a.open();
  await b.open();
  return { ...w, a, b };
}

