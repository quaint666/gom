import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatEvent, ChatMessage, Conversation } from '../Scripts/api.js';
import type { ChatDeps } from '../Scripts/pages/chat.js';
import { C1, C2, at, chat, created, msg, recalled, startChat, withLast } from './chat-harness.js';
import { fail, flush, ok, text } from './helpers.js';

/** The chat page when what it holds has gone stale: events that arrive out of turn, chats that close, and a line that came back. */

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

const start = (opts: Parameters<typeof startChat>[1] = {}) => startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh'), chat(C2, 'Lan')], history: { [C1]: [msg(5, 'minh', 'tin năm'), msg(6, 'mom', 'tin sáu')], [C2]: [] }, ...opts });
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector);
const tap = async (selector: string) => { $(selector)!.click(); await flush(); };
const field = () => $<HTMLTextAreaElement>('.composer textarea')!;
const type = async (value: string) => { field().value = value; field().setSelectionRange(value.length, value.length); field().dispatchEvent(new Event('input', { bubbles: true })); await flush(); };
const submit = async () => { $('form.composer')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); };
const menuOf = async (id: string) => tap(`[data-msg="${id}"] button[data-menu]`);
const openChat = async (id: string) => tap(`[data-chat="${id}"]`);

describe('chat: an event about a message that is not loaded', () => {
  it('DLV-1: a recall of a message older than what is loaded is not added, so older messages page from the right place', async () => {
    const h = start({ hasMore: true });
    await flush();
    h.handlers().event(C1, recalled(msg(2, 'minh'), 7));
    await flush();
    expect($('[data-msg="id2"]')).toBeNull();
    await tap('[data-older]');
    expect(h.api.history).toHaveBeenLastCalledWith(C1, 5, undefined);
  });

  it('DLV-1: a recall of a message newer than the oldest loaded, missed until now, is shown', async () => {
    const h = start();
    await flush();
    h.handlers().events(C1, [recalled(msg(7, 'minh'), 7)], false);
    await flush();
    expect($('[data-msg="id7"]')).not.toBeNull();
  });
});

describe('chat: events that arrive while a conversation loads', () => {
  it('MSG-10: a recall that arrives before the history answer is not undone by it', async () => {
    let answer!: () => void;
    const history = vi.fn(async () => { await new Promise<void>((r) => { answer = r; }); return ok({ messages: [msg(5, 'minh', 'lời bí mật')], hasMore: false, lastSeq: 5 }); });
    const h = start({ api: { history } });
    await flush();
    h.handlers().event(C1, recalled(msg(5, 'minh'), 6));
    answer();
    await flush();
    expect(text($('.thread-pane')!)).not.toContain('lời bí mật');
    expect($('[data-msg="id5"]')).not.toBeNull();
  });
});

describe('chat: the search of a conversation left behind', () => {
  // no requirement: a search belongs to the conversation it was opened in
  it('closes when another conversation is opened', async () => {
    start();
    await flush();
    await tap('.th-head button[data-search]');
    expect($('.searchbar')).not.toBeNull();
    await openChat(C2);
    expect($('.searchbar')).toBeNull();
  });
});

describe('chat: a voice recording whose chat is closed', () => {
  const recorder = () => ({ stop: vi.fn(async () => null), cancel: vi.fn() });
  const record = async (opts: Parameters<typeof startChat>[1] = {}) => {
    const r = recorder();
    const h = start({ recordVoice: vi.fn(async () => r) as unknown as NonNullable<ChatDeps['recordVoice']>, ...opts });
    await flush();
    await tap('.composer [data-voice]');
    expect($('[data-recording]')).not.toBeNull();
    return { h, r };
  };
  const group: Conversation = { id: C1, kind: 'group', title: 'Nhóm nhà', peer: null, lastSeq: 6, lastReadSeq: 6, unread: 0, lastMessage: null, memberCount: 3 };

  // no requirement: MSG-48 names only cancelling and opening another conversation
  it('is thrown away when the chat is hidden from its menu', async () => {
    const { r } = await record({ api: { setHidden: vi.fn(async () => ok(undefined)) } });
    $(`[data-chat="${C1}"]`)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await flush();
    await tap('[data-hide-chat]');
    expect(r.cancel).toHaveBeenCalledOnce();
  });

  // no requirement: MSG-48 names only cancelling and opening another conversation
  it('is thrown away when you are removed from the group', async () => {
    let chats: Conversation[] = [group];
    const { h, r } = await record({ api: { conversations: vi.fn(async () => ok(structuredClone(chats))), groupMembers: vi.fn(async () => ok([])) } });
    chats = [];
    h.handlers().conversations!();
    await flush();
    expect(r.cancel).toHaveBeenCalledOnce();
  });
});

describe('chat: after the connection comes back', () => {
  it('DLV-10: says again what was read, when the first saying was lost', async () => {
    const unread = withLast(msg(6, 'minh'), { unread: 1, lastReadSeq: 5 });
    const h = start({ chats: [unread], history: { [C1]: [msg(5, 'minh'), msg(6, 'minh')] }, api: { markRead: vi.fn(async () => fail('network', 0)) } });
    await flush();
    const before = h.api.markRead.mock.calls.length;
    h.handlers().state(true);
    await flush();
    expect(h.api.markRead.mock.calls.length).toBe(before + 1);
    expect(h.api.markRead).toHaveBeenLastCalledWith(C1, 6);
  });

  // no requirement: pin changes are not events, so a reconnect asks for them
  it('asks again for the pins of the open chat', async () => {
    let pinned: ChatMessage[] = [];
    const h = start({ api: { pins: vi.fn(async () => ok({ pins: pinned })) } });
    await flush();
    pinned = [msg(5, 'minh', 'tin năm')];
    h.handlers().state(true);
    await flush();
    expect(text($('[data-pinbar]')!)).toContain('tin năm');
  });
});

describe('chat: a catch-up answer with numbers missing', () => {
  // no requirement: spares needless requests
  it('does not ask again for what the answer itself skipped', async () => {
    const h = start();
    await flush();
    const later: ChatEvent[] = [created(msg(9, 'minh')), created(msg(12, 'minh'))];
    h.handlers().events(C1, later, false);
    await flush();
    expect(h.live.sync).not.toHaveBeenCalled();
  });
});

describe('chat: a mention in a change that is sent again', () => {
  const G = '44444444-4444-4444-8444-444444444444';
  const group: Conversation = { id: G, kind: 'group', title: 'Nhóm nhà', peer: null, lastSeq: 1, lastReadSeq: 1, unread: 0, lastMessage: null, memberCount: 3 };
  const person = (id: string, displayName: string) => ({ id, displayName, isMe: false, isFriend: false, gomId: null, request: 'none' as const, role: 'member' as const });

  // no requirement: a change tried again is the same change
  it('is still sent after the first try failed', async () => {
    const edit = vi.fn().mockResolvedValueOnce(fail('network', 0)).mockResolvedValue(ok(undefined));
    start({ path: `/c/${G}`, chats: [group], history: { [G]: [msg(1, 'mom', 'chào', at(10), G)] }, api: { edit, groupMembers: vi.fn(async () => ok([person('u-minh', 'Minh')])) } });
    await flush();
    await menuOf('id1');
    await tap('button[data-edit]');
    await type('chào @Mi');
    await tap('[data-mention-pick="u-minh"]');
    await submit();
    await submit();
    expect(edit.mock.calls.map((c) => c[3])).toEqual([['u-minh'], ['u-minh']]);
  });
});

describe('chat: a draft while an old message is changed', () => {
  // no requirement: a change borrows the field from the draft
  it('comes back when the change is cancelled', async () => {
    start();
    await flush();
    await type('đang viết dở');
    await menuOf('id6');
    await tap('button[data-edit]');
    await tap('[data-cancel-edit]');
    expect(field().value).toBe('đang viết dở');
  });

  // no requirement: a change borrows the field from the draft
  it('comes back after the change is saved', async () => {
    start();
    await flush();
    await type('đang viết dở');
    await menuOf('id6');
    await tap('button[data-edit]');
    await type('tin sáu, sửa');
    await submit();
    expect(field().value).toBe('đang viết dở');
  });
});
