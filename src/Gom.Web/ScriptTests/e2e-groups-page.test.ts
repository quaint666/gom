/** A group's keys as the page meets them: the wrapped `Api` and what groups.ts draws, over a server that judges steps. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../Scripts/api.js';
import { createGroups } from '../Scripts/e2e/groups.js';
import { createSession } from '../Scripts/e2e/session.js';
import { toBase64 } from '../Scripts/keys/crypto.js';
import { say } from '../Scripts/say.js';
import { chat, msg } from './chat-harness.js';
import { box, CHAT, owner, Server, session, sessionApi } from './e2e-harness.js';
import { ok } from './helpers.js';
import { DAY, NOW, pageDefaults, two, world } from './e2e-group-page-harness.js';
import { ALICE, BOB, CAROL } from './e2e-group-harness.js';

beforeEach(pageDefaults);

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

  // no requirement: a group a device can neither follow nor read the list of offers no new start, only the words
  it('a group whose keys this device cannot follow says so, and takes nothing typed', async () => {
    const { group, a, b } = await two();
    group.lie = { number: 0, groupInfo: null, steps: [], welcome: null };
    await b.kept.put(`state:${b.identity.deviceId}:${CHAT}`, undefined);
    await b.open();
    expect(b.bar.textContent).toBe('Khóa mã hóa của nhóm bị lỗi nên chưa gửi được.');
    expect(b.groups.chats.blocked(CHAT)).toBe(true);
    expect(a.groups.chats.blocked(CHAT)).toBe(false);
  });

  /** An makes a step the server takes and nothing can follow or join by. */
  async function spoiled(w: Awaited<ReturnType<typeof two>>) {
    w.group.stale = true;
    await w.a.open();
    w.group.stale = false;
    const junk = toBase64(new Uint8Array(40));
    w.group.steps.at(-1)!.commit = junk;
    w.group.chat!.groupInfo = junk;
  }

  it('E2E-89: a stuck group offers to start the keys again; it asks first, a second yes adds nothing, and both write on', async () => {
    const w = await two();
    const { group, a, b } = w;
    await spoiled(w);
    await b.open();
    expect(b.bar.textContent).toBe('Khóa mã hóa của nhóm bị lỗi nên chưa gửi được. Tạo lại khóa để nhắn tiếp.Tạo lại khóa');
    b.bar.querySelector<HTMLButtonElement>('[data-restart]')!.click();
    await vi.waitFor(() => expect(b.bar.textContent).toContain('Tạo lại khóa cho mọi người? Không hoàn tác được.'));
    b.bar.querySelector<HTMLButtonElement>('[data-restart-no]')!.click();
    await vi.waitFor(() => expect(b.bar.textContent).toBe('Khóa mã hóa của nhóm bị lỗi nên chưa gửi được. Tạo lại khóa để nhắn tiếp.Tạo lại khóa'));
    expect(group.steps.filter((s) => s.restart)).toHaveLength(0);
    b.bar.querySelector<HTMLButtonElement>('[data-restart]')!.click();
    await vi.waitFor(() => expect(b.bar.querySelector('[data-restart-yes]')).not.toBeNull());
    const yes = b.bar.querySelector<HTMLButtonElement>('[data-restart-yes]')!;
    yes.click();
    yes.click();
    await vi.waitFor(() => expect(b.bar.textContent).toBe(''));
    await a.open();
    expect(group.steps.filter((s) => s.restart)).toHaveLength(1);
    expect(await a.lines()).toContain('Bình đã tạo lại khóa của nhóm.');
    await a.say('chào lại');
    expect((await b.thread()).map((m) => m.body)).toEqual(['chào cả nhà', 'chào lại']);
  });

  it('E2E-89: with nobody listed left, one who waits is told a new start trusts the server, and may make one', async () => {
    const { group, page } = await two();
    const c = await page(CAROL);
    group.leave(ALICE);
    group.leave(BOB);
    await c.open();
    expect(c.bar.textContent).toContain('Không còn ai trong danh sách ở trong nhóm. Tạo lại khóa sẽ tin danh sách thành viên của máy chủ.');
    c.tap(c.bar, '[data-restart]');
    await vi.waitFor(() => expect(c.bar.querySelector('[data-restart-yes]')).not.toBeNull());
    c.tap(c.bar, '[data-restart-yes]');
    await vi.waitFor(() => expect(c.bar.textContent).toBe(''));
    expect(group.chat!.people).toEqual([CAROL]);
  });

  it('E2E-38: a group the list shows with encrypted words is held to have keys, though the server then says it has none', async () => {
    const api = { chatKeys: async () => ok({ number: 0, people: [] }) };
    const groups = createGroups({ api: api as unknown as Api, box: box(), userId: ALICE, deviceId: 'a', words: { safety: say.safety, keyChanged: say.chat.keyChanged, cancel: say.common.cancel } });
    expect(groups.chats.isSealed(CHAT)).toBe(false);
    await groups.listed([{ ...chat(CHAT, 'Nhóm'), kind: 'group' as const, lastMessage: { ...msg(1, 'minh'), sealed: true } as never }]);
    expect(groups.chats.isSealed(CHAT)).toBe(true);
  });

  it('E2E-89: a stuck one-to-one chat offers the same, and sends again after it', async () => {
    const server = new Server();
    const [alice, bob] = [owner(server, ALICE), owner(server, BOB)];
    const b = session(server, bob);
    await b.start();
    const api = {
      conversations: async () => ok([{ ...chat(CHAT, 'Bình'), kind: 'direct' as const }]),
      chatKeys: async (_c: string, after: number) => ok(await server.read(CHAT, after)),
    };
    const groups = createGroups({ api: api as unknown as Api, box: box(), userId: ALICE, deviceId: 'a', words: { safety: say.safety, keyChanged: say.chat.keyChanged, cancel: say.common.cancel } });
    const a = session(server, alice);
    const page = createSession({ api: sessionApi(server, alice.backup, { device: a.id, person: ALICE }), identity: a.identity, userId: ALICE, box: a.kept, groups: groups.port });
    groups.use(page);
    const bar = document.createElement('div');
    groups.chats.listen(() => groups.chats.draw(bar, CHAT, 'bar'));
    await page.sync(CHAT);
    await b.sync(CHAT);
    const junk = toBase64(new Uint8Array(40));
    server.steps.push({ ...server.steps.at(-1)!, number: server.steps.length + 1, commit: junk });
    server.groupInfo = junk;

    expect(await page.seal(CHAT, 'x', { text: 'chưa được' })).toEqual({ ok: false, why: 'refused' });
    expect(bar.textContent).toBe('Khóa mã hóa của cuộc trò chuyện này bị lỗi nên chưa gửi được. Tạo lại khóa để nhắn tiếp.Tạo lại khóa');
    expect(groups.chats.blocked(CHAT)).toBe(true);
    bar.querySelector<HTMLButtonElement>('[data-restart]')!.click();
    await vi.waitFor(() => expect(bar.querySelector('[data-restart-yes]')).not.toBeNull());
    bar.querySelector<HTMLButtonElement>('[data-restart-yes]')!.click();
    await vi.waitFor(() => expect(bar.textContent).toBe(''));
    expect((await page.seal(CHAT, 'y', { text: 'được rồi' })).ok).toBe(true);
    expect(groups.chats.blocked(CHAT)).toBe(false);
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

  it('E2E-107: without this device’s keys nothing is written to a group, with keys or not', async () => {
    const { group, readable, page } = world();
    const [a, locked] = [await page(ALICE), await page(BOB, { locked: true })];
    expect(await locked.say('đọc được')).toMatchObject({ ok: false, error: 'chat_encrypted' });
    await a.say('mã hóa');
    expect(group.chat).not.toBeNull();
    expect(await locked.say('nữa')).toMatchObject({ ok: false, error: 'chat_encrypted' });
    expect(readable).toEqual([]);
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

  it('E2E-38: neither an edit nor a reaction goes readably to a group before it has keys', async () => {
    const { page } = world();
    const a = await page(ALICE);
    await page(BOB);
    await a.api.edit(CHAT, 'old', 'đã sửa');
    await a.api.react(CHAT, 'old', '👍');
    expect(JSON.stringify(a.plain.edit.mock.calls)).not.toContain('đã sửa');
    expect(JSON.stringify(a.plain.react.mock.calls)).not.toContain('👍');
  });

  it('E2E-8: a search in a group without keys does not send the words to the server', async () => {
    const { page } = world();
    const a = await page(ALICE);
    await a.api.conversations();
    await a.api.search(CHAT, 'bí mật', () => undefined);
    expect(a.plain.search).not.toHaveBeenCalled();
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
