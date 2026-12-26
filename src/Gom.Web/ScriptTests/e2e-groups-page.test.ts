/** A group's keys as the page meets them: the wrapped `Api` and what groups.ts draws, over a server that judges steps. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, ChatMessage, Conversation, GroupMember, Sealed } from '../Scripts/api.js';
import { createGroups } from '../Scripts/e2e/groups.js';
import { wrap } from '../Scripts/e2e/page.js';
import { createSession, type SessionApi } from '../Scripts/e2e/session.js';
import { certify, fromBase64, newIdentity, toBase64, type Identity } from '../Scripts/keys/crypto.js';
import { say } from '../Scripts/say.js';
import { chat, msg } from './chat-harness.js';
import { box, CHAT, sessionApi } from './e2e-harness.js';
import { ALICE, BOB, CAROL, Group } from './e2e-group-harness.js';
import { ok } from './helpers.js';

const NAMES: Record<string, string> = { [ALICE]: 'An', [BOB]: 'Bình', [CAROL]: 'Chi' };
const DAY = 24 * 60 * 60 * 1000, NOW = Date.parse('2026-12-26T00:00:00Z');

/** One server with a group on it, and pages of its members' devices. */
function world() {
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
    const existing = group.accounts.people.has(id);
    const who = existing ? owners.get(id)! : group.person(id, opts.member ?? true);
    owners.set(id, who);
    if (existing && opts.member !== false && !group.members.has(id)) group.join(id);
    const fresh = newIdentity();
    const identity: Identity = { ...fresh, accountSecret: who.accountSecret, accountPublic: fromBase64(who.accountKey), backupKey: newIdentity().backupKey };
    const certificate = certify(who.accountSecret, id, identity.deviceId, identity.devicePublic);
    group.accounts.people.get(id)!.devices.push({ id: identity.deviceId, publicKey: toBase64(identity.devicePublic), certificate: toBase64(certificate), live: true });
    const backup = backups.get(id) ?? new Map();
    backups.set(id, backup);
    const members = (): GroupMember[] => [...group.members.keys()].map((m) => ({ id: m, displayName: NAMES[m]!, isMe: m === id, isFriend: friends.has(m), gomId: null, request: 'none', role: 'member' }));
    const list = (): Conversation[] => out.has(id) ? [] : [{ ...chat(CHAT, 'Nhà', stored.length === 0 ? {} : { lastMessage: { seq: stored.length, body: '', createdAt: stored.at(-1)!.createdAt, sender: stored.at(-1)!.sender, clientId: stored.at(-1)!.clientId, sealed: stored.at(-1)!.sealed! } }), kind: 'group' }];
    const api = {
      ...sessionApi(group.accounts, backup, { device: identity.deviceId, person: id }),
      chatKeys: async (_c: string, after: number) => out.has(id) ? { ok: false as const, status: 404, error: 'not_found' as const } : ok(group.read(after, identity.deviceId)),
      chatStep: async (_c: string, number: number, step: never) => group.step(number, step, identity.deviceId) ? ok(undefined) : { ok: false as const, status: 409, error: 'step_taken' as const },
      groupMembers: async () => ok(members()),
      conversations: async () => ok(list()),
      history: async () => ok({ messages: structuredClone(stored), hasMore: false, lastSeq: stored.length }),
      // The real server takes nothing readable once a group has keys.
      send: vi.fn(async (_c: string, _id: string, body: string) => {
        if (group.chat !== null) return { ok: false as const, status: 409, error: 'chat_encrypted' as const };
        readable.push(body);
        return ok(msg(1, 'mom', body, undefined, CHAT));
      }),
      sendSealed: async (_c: string, clientId: string, sent: Omit<Sealed, 'device'>, _reply?: string, attachments?: string[]) => {
        const message: ChatMessage = { ...msg(stored.length + 1, 'mom', '', undefined, CHAT), clientId, sender: { id, displayName: NAMES[id]! }, sealed: { ...sent, device: identity.deviceId, replyTo: null } };
        if (attachments) message.attachments = attachments.map((a) => ({ id: a, kind: 'file' as const, name: '', size: 32, width: null, height: null }));
        stored.push(message);
        return ok(structuredClone(message));
      },
      // As the server does: sealed only where there are keys, readable only where there are none.
      edit: vi.fn(async (_c: string, message: string, said: string | Omit<Sealed, 'device'>) => {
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
    const words = { safety: say.safety, keyChanged: say.chat.keyChanged };
    const groups = createGroups({ api: api as unknown as Api, box: kept, userId: id, deviceId: identity.deviceId, words });
    const session = createSession({ api: api as unknown as SessionApi, identity, userId: id, box: kept, groups: groups.port, now: () => NOW });
    groups.use(session);
    await session.start();
    const wrapped = wrap(api as unknown as Api, opts.locked ? null : session, 'không mở được', undefined, undefined, opts.locked ? undefined : groups);
    const bar = document.createElement('div'), people = document.createElement('div');
    const redraw = () => { groups.chats.draw(bar, CHAT, 'bar'); groups.chats.draw(people, CHAT, 'members'); };
    groups.chats.listen(redraw);
    return {
      id, ...wrapped, plain: api, kept, groups, session, bar, people, identity,
      async open() { await groups.chats.open(CHAT); redraw(); },
      say: (words_: string) => wrapped.api.send(CHAT, newIdentity().deviceId, words_),
      thread: async () => (await wrapped.api.history(CHAT, undefined) as { data: { messages: ChatMessage[] } }).data.messages,
      lines: async () => [...groups.chats.lines(CHAT, await (async () => stored)(), true).values()].flat(),
      tap(where: HTMLElement, what: string) { where.querySelector<HTMLButtonElement>(what)!.click(); },
    };
  }
  const owners = new Map<string, ReturnType<Group['person']>>();
  return { group, stored, readable, held, friends, out, page };
}

beforeEach(() => {
  document.documentElement.lang = 'vi';
  URL.createObjectURL = (blob: Blob) => `blob:${blob.type}:${blob.size}`;
});

/** An and Bình, with the group's keys made by An's first words. */
async function two() {
  const w = world();
  const [a, b] = [await w.page(ALICE), await w.page(BOB)];
  await a.say('chào cả nhà');
  await a.open();
  await b.open();
  return { ...w, a, b };
}

describe('a group’s keys on the page', () => {
  it('E2E-107: opening a group with no keys makes none', async () => {
    const { group, page } = world();
    const a = await page(ALICE);
    await page(BOB);
    await a.open();
    await a.api.history(CHAT, undefined);
    expect(group.steps).toHaveLength(0);
    expect(a.groups.chats.isSealed(CHAT)).toBe(false);
  });

  it('E2E-81: the first send makes the keys, seals the words, and tells its maker for whom; the others read them', async () => {
    const { group, stored, readable, a, b } = await two();
    expect(group.chat!.people).toEqual([ALICE, BOB]);
    expect(readable).toEqual([]);
    expect(JSON.stringify(stored)).not.toContain('chào cả nhà');
    expect((await b.thread())[0]!.body).toBe('chào cả nhà');
    expect(await a.lines()).toEqual(['Tin nhắn từ đây được mã hóa đầu cuối.', 'Khóa của nhóm được tạo cho: An, Bình.']);
    expect(await b.lines()).toEqual(['Tin nhắn từ đây được mã hóa đầu cuối.']);
  });

  it('E2E-83: someone the server added and the list does not hold is told they wait, and cannot send', async () => {
    const { group, a, page } = await two();
    const c = await page(CAROL);
    await c.open();
    expect(c.bar.textContent).toBe('Bạn đang chờ một thành viên cho vào. Tin nhắn mới chưa mở được.');
    expect(c.groups.chats.blocked(CHAT)).toBe(true);
    const steps = group.steps.length;
    expect((await c.say('cho vào với')).ok).toBe(false);
    expect(group.steps).toHaveLength(steps);
    await a.open();
    expect(a.bar.querySelector('[data-group-waiting]')!.textContent).toBe('Chi đang chờ được cho vào.Cho vào');
  });

  it('E2E-83: one tap on Cho vào lets them in, a second tap adds nothing, and they read and send from then on', async () => {
    const { group, a, page } = await two();
    const c = await page(CAROL);
    await a.open();
    const button = a.bar.querySelector<HTMLButtonElement>('[data-let-in]')!;
    const steps = group.steps.length;
    button.click();
    button.click();
    await vi.waitFor(() => expect(a.bar.textContent).toBe(''));
    await a.open();
    expect(group.chat!.people.filter((p) => p === CAROL)).toEqual([CAROL]);
    expect(group.steps).toHaveLength(steps + 1);
    await a.say('chào Chi');
    await c.open();
    expect(c.bar.textContent).toBe('');
    expect((await c.thread()).map((m) => m.body)).toEqual(['không mở được', 'chào Chi']);
    expect((await c.say('chào An')).ok).toBe(true);
  });

  it('E2E-90: each device says who added whom, for a change it checked itself', async () => {
    const { a, b, page } = await two();
    const c = await page(CAROL);
    await a.open();
    a.tap(a.bar, '[data-let-in]');
    await vi.waitFor(() => expect(a.bar.textContent).toBe(''));
    await b.open();
    await c.open();
    expect(await a.lines()).toContain('An đã thêm Chi vào khóa của nhóm.');
    expect(await b.lines()).toContain('An đã thêm Chi vào khóa của nhóm.');
    expect(await c.lines()).not.toContain('An đã thêm Chi vào khóa của nhóm.');
  });

  it('E2E-45: a member’s new key is said in the chat', async () => {
    const { a, group } = await two();
    group.accounts.person(BOB);
    await a.open();
    expect(await a.lines()).toContain('Khóa mã hóa của Bình đã thay đổi.');
  });

  it('E2E-87: a sixth device of one person is told why it cannot read', async () => {
    const { group, page } = await two();
    for (let i = 0; i < 4; i++) await (await page(ALICE)).open();
    const sixth = await page(ALICE);
    await sixth.open();
    expect(group.chat!.devices).not.toContain(sixth.identity.deviceId);
    expect(sixth.bar.textContent).toBe('Bạn đã dùng 5 thiết bị, nên thiết bị này chưa đọc được tin mới của nhóm. Hãy đăng xuất một thiết bị trong Cài đặt.');
  });

  // no requirement: joining again and starting the keys over (E2E-89) are not built; this is only the words a stuck group shows
  it('a group whose keys this device cannot follow says so, and takes nothing typed', async () => {
    const { group, a, b } = await two();
    group.lie = { number: 0, groupInfo: null, steps: [], welcome: null };
    await b.kept.put(`state:${b.identity.deviceId}:${CHAT}`, undefined);
    await b.open();
    expect(b.bar.textContent).toBe('Khóa của nhóm bị kẹt, nên chưa gửi được.');
    expect(b.groups.chats.blocked(CHAT)).toBe(true);
    expect(a.groups.chats.blocked(CHAT)).toBe(false);
  });

  it('E2E-83: a step made elsewhere, or the line coming back, brings the open group up to date', async () => {
    const { a, page } = await two();
    await page(CAROL);
    const handlers = { state: vi.fn(), event: vi.fn(), events: vi.fn(), conversations: vi.fn(), read: vi.fn(), pins: vi.fn(), hidden: vi.fn(), cleared: vi.fn(), slow: vi.fn(), ended: vi.fn(), replaced: vi.fn() };
    await a.open();
    const live = a.live(handlers);
    for (const news of [() => live.keys!(CHAT), () => live.conversations(), () => live.state(true)]) {
      const into = document.createElement('div');
      a.groups.chats.listen(() => a.groups.chats.draw(into, CHAT, 'bar'));
      news();
      await vi.waitFor(() => expect(into.querySelector('[data-let-in]')).not.toBeNull());
    }
  });

  it('E2E-83: a member who adds someone inside Gom lists them in the same act', async () => {
    const { group, a, page } = await two();
    await page(CAROL, { member: false });
    await a.api.addMember(CHAT, CAROL);
    expect(group.chat!.people).toContain(CAROL);
    expect(await a.lines()).toContain('An đã thêm Chi vào khóa của nhóm.');
  });

  it('E2E-106: a group missing from the list once a person is removed leaves no key of it on their device', async () => {
    const { a, b, out, group } = await two();
    expect(await b.kept.get(`key:${CHAT}:2`)).toBeDefined();
    await a.api.conversations();
    expect(await a.kept.get(`key:${CHAT}:2`)).toBeDefined();
    group.leave(BOB);
    out.add(BOB);
    await b.api.conversations();
    expect(await b.kept.get(`key:${CHAT}:2`)).toBeUndefined();
    expect(await b.kept.get(`state:${b.identity.deviceId}:${CHAT}`)).toBeUndefined();
    expect(b.groups.chats.isSealed(CHAT)).toBe(false);
  });

  it('E2E-88: a step older than seven days is replaced before anything is sealed, and a newer one is kept', async () => {
    const { group, stored, a, b } = await two();
    group.stepAt = new Date(NOW - 7 * DAY + 1000).toISOString();
    const steps = group.steps.length;
    await a.say('còn mới');
    expect(group.steps).toHaveLength(steps);
    group.stepAt = new Date(NOW - 7 * DAY - 1000).toISOString();
    const step = group.step.bind(group);
    vi.spyOn(group, 'step').mockImplementation((number, sent, sender) => { const taken = step(number, sent, sender); group.stepAt = new Date(NOW).toISOString(); return taken; });
    await a.say('đã cũ');
    expect(group.steps).toHaveLength(steps + 1);
    expect(stored.at(-1)!.sealed!.keyNumber).toBe(steps + 1);
    expect((await b.thread()).at(-1)!.body).toBe('đã cũ');
  });

  /** Bình starts over: a new account key, and a new device that another member's next step lets in. */
  async function changedKey() {
    const w = await two();
    w.a.tap(w.a.people, '[data-safety-verify]');
    await vi.waitFor(() => expect(w.a.people.textContent).toContain('Đã xác minh'));
    w.group.accounts.person(BOB);
    return w;
  }

  it('E2E-45: a verified person’s new key stops the group’s sends and shows the new number, to be taken in the group', async () => {
    const { a, group } = await changedKey();
    await a.open();
    expect(a.bar.textContent).toContain('Khóa mã hóa của Bình đã thay đổi.');
    const steps = group.steps.length;
    expect((await a.say('giữ lại')).ok).toBe(false);
    expect(group.steps).toHaveLength(steps);
    a.tap(a.bar, '[data-safety-approve]');
    await vi.waitFor(() => expect(a.bar.textContent).toBe(''));
    expect((await a.say('gửi được rồi')).ok).toBe(true);
  });

  it('E2E-59: for a friend the group says to take the new key in their own chat, with no button here', async () => {
    const { a, friends } = await changedKey();
    friends.add(BOB);
    await a.open();
    expect(a.bar.textContent).toContain('Chấp nhận khóa mới trong trò chuyện riêng với Bình.');
    expect(a.bar.querySelector('[data-safety-approve]')).toBeNull();
  });

  it('E2E-107: without this device’s keys a group with none still takes readable words, and one with keys does not', async () => {
    const { group, readable, page } = world();
    const [a, locked] = [await page(ALICE), await page(BOB, { locked: true })];
    expect((await locked.say('đọc được')).ok).toBe(true);
    expect(readable).toEqual(['đọc được']);
    await a.say('mã hóa');
    expect(group.chat).not.toBeNull();
    expect(await locked.say('nữa')).toMatchObject({ ok: false, error: 'chat_encrypted' });
  });

  it('E2E-105: lists who the keys are for with each one’s safety number', async () => {
    const { a } = await two();
    expect(a.people.querySelector('h3')!.textContent).toBe('Bình');
    expect(a.people.querySelector('[data-safety-number]')!.textContent).toMatch(/^\d{5}( \d{5}){11}$/);
  });
});

/** An's one message in a group that has keys, read by Bình. */
async function saidInGroup() {
  const w = await two();
  const id = w.stored[0]!.id;
  const read = async (who = w.b) => (await who.thread())[0]!;
  await read(w.a);
  await read();
  return { ...w, id, read };
}

describe('edits, reactions and passing on in a group', () => {
  it('E2E-41: an edit in a group with keys goes sealed, and the others read the new words', async () => {
    const { a, id, read } = await saidInGroup();
    expect(await a.api.edit(CHAT, id, 'đã sửa')).toMatchObject({ ok: true });
    expect((await read()).body).toBe('đã sửa');
    expect(JSON.stringify(a.plain.edit.mock.calls)).not.toContain('đã sửa');
  });

  it('E2E-78: a reaction in a group with keys goes sealed, and the others see it', async () => {
    const { a, id, read } = await saidInGroup();
    expect(await a.api.react(CHAT, id, '👍')).toMatchObject({ ok: true });
    expect((await read()).reactions).toEqual([{ emoji: '👍', users: [{ id: ALICE, displayName: 'An' }] }]);
    expect(JSON.stringify(a.plain.react.mock.calls)).not.toContain('👍');
  });

  it('E2E-107: an edit and a reaction in a group without keys stay readable and make none', async () => {
    const { group, page } = world();
    const a = await page(ALICE);
    await page(BOB);
    expect(await a.api.edit(CHAT, 'old', 'đã sửa')).toMatchObject({ ok: true });
    expect(await a.api.react(CHAT, 'old', '👍')).toMatchObject({ ok: true });
    expect(a.plain.react.mock.calls[0]![2]).toBe('👍');
    expect(group.steps).toHaveLength(0);
  });

  it('E2E-77: a sticker sent to a group goes sealed', async () => {
    const { a, stored } = await saidInGroup();
    expect(await a.api.sendSticker(CHAT, 'k9', '1f600')).toMatchObject({ ok: true });
    expect(stored).toHaveLength(2);
    expect(a.plain.sendSticker).not.toHaveBeenCalled();
  });

  it('E2E-97: a readable file passed on into a group with keys is sent up again sealed, not copied by the server', async () => {
    const { a, held, stored } = await saidInGroup();
    const old = { id: '99999999-9999-4999-8999-999999999999', kind: 'file' as const, name: 'sổ.pdf', size: 4, width: null, height: null };
    held.set(old.id, new Uint8Array([1, 2, 3, 4]));
    stored.unshift({ ...msg(0, 'mom', 'trước khóa', undefined, CHAT), attachments: [old] });
    await a.thread();
    expect(await a.api.copyAttachment(CHAT, old.id)).toMatchObject({ ok: true, data: { name: 'sổ.pdf' } });
    expect(a.plain.copyAttachment).not.toHaveBeenCalled();
    expect(a.plain.uploadSealed).toHaveBeenCalledOnce();
  });

  it('E2E-97: a readable file passed on into a group not sealed yet makes its keys, as anything sent there does', async () => {
    const { group, a, held, stored } = await (async () => { const w = world(); const a = await w.page(ALICE); await w.page(BOB); return { ...w, a }; })();
    const old = { id: '99999999-9999-4999-8999-999999999999', kind: 'file' as const, name: 'sổ.pdf', size: 4, width: null, height: null };
    held.set(old.id, new Uint8Array([1, 2, 3, 4]));
    stored.push({ ...msg(1, 'mom', 'trước khóa', undefined, CHAT), attachments: [old] });
    await a.thread();
    expect(await a.api.copyAttachment(CHAT, old.id)).toMatchObject({ ok: true });
    expect(group.chat).not.toBeNull();
    expect(a.plain.copyAttachment).not.toHaveBeenCalled();
  });
});
