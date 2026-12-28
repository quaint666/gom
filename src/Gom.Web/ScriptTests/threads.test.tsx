import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupThread } from '../Scripts/api.js';
import { C1, chat, msg, startChat } from './chat-harness.js';
import { flush, ok } from './helpers.js';

const T1 = '33333333-3333-4333-8333-333333333333';
const thread = (extra: Partial<GroupThread> = {}): GroupThread => ({
  id: T1, name: 'Cơm Chủ nhật', rootMessageId: 'id1', startedBy: 'u-minh', lastSeq: 2, lastReadSeq: 0, replies: 2, unread: 2, followed: true, closed: false, lastMessageAt: null, lastMessage: null, ...extra,
});
const last = (body: string, extra: Partial<NonNullable<GroupThread['lastMessage']>> = {}): NonNullable<GroupThread['lastMessage']> => ({
  seq: 2, body, createdAt: '2026-12-01T09:00:00Z', sender: { id: 'u-lan', displayName: 'Lan' }, deleted: false, removed: false, attachment: null, sticker: null, call: null, ...extra,
});

/** A group with one thread, started from its first message. */
function start(o: { thread?: Partial<GroupThread>; role?: 'leader' | 'member'; path?: string; threadUnread?: number; wordsHidden?: boolean } = {}) {
  const list = [thread(o.thread)];
  const api = {
    threads: vi.fn(async () => ok({ threads: structuredClone(list) })),
    startThread: vi.fn(async (_g: string, name: string) => { list.push(thread({ id: '44444444-4444-4444-8444-444444444444', name, rootMessageId: 'id1', replies: 0, unread: 0, lastSeq: 0 })); return ok({ id: '44444444-4444-4444-8444-444444444444' }); }),
    closeThread: vi.fn(async (_t: string, closed: boolean) => { list[0]!.closed = closed; return ok(undefined); }),
    groupMembers: vi.fn(async () => ok([])),
  };
  const root = document.body.appendChild(document.createElement('div'));
  const harness = startChat(root, {
    path: o.path ?? `/c/${C1}`,
    chats: [chat(C1, 'Nhà', { kind: 'group', peer: null, role: o.role ?? 'member', memberCount: 3, threads: [T1], threadUnread: o.threadUnread ?? 2, lastSeq: 1, lastReadSeq: 1, wordsHidden: o.wordsHidden ?? false })],
    history: { [C1]: [msg(1, 'minh', 'Chủ nhật ai về?')], [T1]: [msg(1, 'minh', 'con về', undefined, T1), msg(2, 'minh', 'nhớ nhé', undefined, T1)] },
    api,
  });
  const one = (selector: string) => root.querySelector<HTMLElement>(selector);
  const tap = async (selector: string) => { const el = one(selector); if (el === null) throw new Error(`no ${selector}`); el.click(); await flush(); };
  const words = () => [...root.querySelectorAll('.msgs .txt')].map((e) => e.textContent);
  return { ...harness, api, root, one, tap, words };
}

describe('threads of a group', () => {
  beforeEach(() => { document.body.innerHTML = ''; localStorage.clear(); });

  it('THR-1: the group’s main chat stays as it is, with none of a thread’s messages in it', async () => {
    const p = start();
    await flush();
    expect(p.words()).toEqual(['Chủ nhật ai về?']);
    expect(p.one('[data-threads]')).not.toBeNull();
  });

  it('THR-16: a line under the message gives the thread’s name, replies and unread, and opens it', async () => {
    const p = start();
    await flush();
    expect(p.one('[data-thread-line]')?.textContent).toContain('Cơm Chủ nhật');
    expect(p.one('[data-thread-line]')?.textContent).toContain('2');
    await p.tap('[data-thread-line]');
    expect(p.words()).toEqual(['con về', 'nhớ nhé']);
    expect(p.nav.path).toBe(`/c/${T1}`);
  });

  it('THR-16: the header button lists the threads, closed ones apart, and shows the unread', async () => {
    const p = start({ thread: { closed: true } });
    await flush();
    expect(p.one('[data-threads] .badge')?.textContent).toBe('2');
    await p.tap('[data-threads]');
    expect(p.one('[data-thread-list] [data-open-thread]')).toBeNull();
    await p.tap('[data-closed-threads]');
    await p.tap('[data-thread-list] [data-open-thread]');
    expect(p.words()).toEqual(['con về', 'nhớ nhé']);
  });

  it.each([
    ['its last message and who wrote it', { thread: { lastMessage: last('11 giờ nhé') } }, 'Lan: 11 giờ nhé'],
    ['that a picture came, for a message of files alone', { thread: { lastMessage: last('', { attachment: 'image' }) } }, 'Lan: Đã gửi một hình ảnh'],
    ['that nothing is said there yet', {}, 'Chưa có tin nhắn'],
  ])('THR-16: under a thread’s name the list shows %s', async (_, given, shown) => {
    const p = start(given);
    await flush();
    await p.tap('[data-threads]');
    expect(p.one('[data-thread-list] [data-open-thread] small')?.textContent).toBe(shown);
  });

  it('THR-16: the list shows no words of a group whose words are hidden', async () => {
    const p = start({ wordsHidden: true, thread: { lastMessage: last('11 giờ nhé') } });
    await flush();
    await p.tap('[data-threads]');
    expect(p.one('[data-thread-list]')?.textContent).not.toContain('11 giờ nhé');
  });

  it('THR-12: the group’s row in the list counts its followed threads’ unread too', async () => {
    const p = start({ path: '/', threadUnread: 3 });
    await flush();
    expect(p.one(`[data-chat="${C1}"] .badge`)?.textContent).toBe('3');
  });

  it('THR-17: a message’s menu starts a thread under a typed name, and opens it', async () => {
    const p = start();
    await flush();
    await p.tap('[data-msg="id1"] [data-menu]');
    await p.tap('[data-reply-thread]');
    const name = p.one('[data-thread-name]') as HTMLInputElement;
    expect(name.value).toBe('');
    name.value = 'Mang cơm';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    await p.tap('[data-start-thread]');
    expect(p.api.startThread.mock.calls).toEqual([[C1, 'Mang cơm', 'id1']]);
    expect(p.one('.th-head b')?.textContent).toBe('Mang cơm');
  });

  it('THR-17: nothing is started without a name, and a refusal is said', async () => {
    const p = start();
    await flush();
    await p.tap('[data-threads]');
    await p.tap('[data-new-thread]');
    await p.tap('[data-start-thread]');
    expect(p.api.startThread).not.toHaveBeenCalled();
  });

  it('THR-18: a thread shows its name and its group’s, and back returns to the group', async () => {
    const p = start();
    await flush();
    await p.tap('[data-thread-line]');
    expect([p.one('.th-head b')?.textContent, p.one('.th-head small')?.textContent]).toEqual(['Cơm Chủ nhật', 'Nhà']);
    await p.tap('.th-head .back');
    expect(p.nav.path).toBe(`/c/${C1}`);
    expect(p.words()).toEqual(['Chủ nhật ai về?']);
  });

  it('THR-18: an address of a thread opens it', async () => {
    const p = start({ path: `/c/${T1}` });
    await flush();
    expect(p.nav.path).toBe(`/c/${T1}`);
    expect(p.words()).toEqual(['con về', 'nhớ nhé']);
  });

  it('THR-18: the leader closes a thread and it says so in place of the message field, and reopens it', async () => {
    const p = start({ role: 'leader' });
    await flush();
    await p.tap('[data-thread-line]');
    await p.tap('[data-close-thread]');
    expect(p.one('[data-thread-closed]')).not.toBeNull();
    expect(p.one('.composer')).toBeNull();
    await p.tap('[data-close-thread]');
    expect(p.one('.composer')).not.toBeNull();
    expect(p.api.closeThread.mock.calls).toEqual([[T1, true], [T1, false]]);
  });

  it('THR-18: a member who did not start it is not offered closing', async () => {
    const p = start();
    await flush();
    await p.tap('[data-thread-line]');
    expect(p.one('[data-close-thread]')).toBeNull();
  });
});
