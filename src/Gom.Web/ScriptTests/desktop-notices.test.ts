// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { AccountNotice, FriendLists } from '../Scripts/api.js';
import type { ChatDeps } from '../Scripts/pages/chat.js';
import { at, C1, chat, created, me, msg, startChat, withLast } from './chat-harness.js';
import { flush, ok } from './helpers.js';

type Note = { c: string; title: string; body: string };
type Level = 'words' | 'name' | 'nothing';

/** The part of the desktop app the chat page uses: what it was asked to show, and a way to click a notification. */
function fakeDesktop(level: Level = 'words') {
  const notes: Note[] = [];
  let opened: (c: string) => void = () => undefined;
  const desktop: NonNullable<ChatDeps['desktop']> = {
    notify: (n) => { notes.push(n); },
    unread: () => undefined,
    onOpen: (cb) => { opened = cb; },
    settings: () => ({ notifications: true, level, closeToTray: true }),
  };
  return { desktop, notes, click: (c: string) => opened(c) };
}

const root = () => { const el = document.createElement('div'); document.body.replaceChildren(el); return el; };
const family = (extra = {}) => chat(C1, 'Gia đình', { kind: 'group', title: 'Gia đình', peer: null, muted: true, ...extra });
const named = (seq: number, extra = {}) => ({ ...msg(seq, 'minh', 'xuống ăn cơm'), mentions: ['u-mom'], ...extra });

describe('chat: how much of a message a desktop notification carries', () => {
  // An emoji of several code points counts as one character, as a person counts.
  const long = `${'👨‍👩‍👧'.repeat(99)}ab${'c'.repeat(80)}`;
  const first100 = `${'👨‍👩‍👧'.repeat(99)}a`;

  it('NOT-2: the first 100 characters of a new message', async () => {
    const d = fakeDesktop();
    const h = startChat(root(), { chats: [chat(C1, 'Minh')], desktop: d.desktop });
    await flush();
    h.handlers().event(C1, created(msg(1, 'minh', long)));
    await flush();
    expect(d.notes.map((n) => n.body)).toEqual([first100]);
  });

  it('NOT-2: the first 100 characters of one that names you in a muted group', async () => {
    const d = fakeDesktop();
    const h = startChat(root(), { chats: [family()], desktop: d.desktop, api: { blocks: vi.fn(async () => ok([])) } });
    await flush();
    h.handlers().event(C1, created({ ...msg(1, 'minh', long), mentions: ['u-mom'] }));
    await flush();
    expect(d.notes.map((n) => n.body)).toEqual([`Minh đã nhắc đến bạn: ${first100}`]);
  });
});

describe('chat: a mention through a muted chat on the desktop', () => {
  async function arrive(message: ReturnType<typeof named>, level: Level = 'words', blocks: unknown[] = []) {
    const d = fakeDesktop(level);
    const h = startChat(root(), { chats: [family()], desktop: d.desktop, api: { blocks: vi.fn(async () => ok(blocks)) } });
    await flush();
    h.handlers().event(C1, created(message));
    await flush();
    return { d, h };
  }

  it('PLT-12: announces a message that names you in a muted group, and says you were named', async () => {
    const { d } = await arrive(named(1));
    expect(d.notes).toEqual([{ c: C1, title: 'Gia đình', body: 'Minh đã nhắc đến bạn: xuống ăn cơm' }]);
  });

  it('MSG-24: at "name" says who named you without the words, and at "nothing" names nobody', async () => {
    expect((await arrive(named(1), 'name')).d.notes).toEqual([{ c: C1, title: 'Gia đình', body: 'Minh đã nhắc đến bạn: Tin nhắn mới' }]);
    expect((await arrive(named(1), 'nothing')).d.notes).toEqual([{ c: C1, title: 'Gom', body: 'Có người nhắc đến bạn' }]);
  });

  it('MSG-24: stays silent for "@all" through a mute, and for a writer you blocked', async () => {
    expect((await arrive(named(1, { mentions: [], mentionsAll: true }))).d.notes).toEqual([]);
    expect((await arrive(named(1), 'words', [{ id: 'u-minh', gomId: 'minh', displayName: 'Minh' }])).d.notes).toEqual([]);
  });

  it('MSG-24: tells of an edit that names you, once, however often the message changes after', async () => {
    const d = fakeDesktop();
    const before = msg(1, 'minh', 'xuống ăn cơm');
    const h = startChat(root(), { path: '/', chats: [family({ lastSeq: 1, unread: 1 })], desktop: d.desktop, api: { blocks: vi.fn(async () => ok([])) } });
    await flush();
    const edited = { ...before, mentions: ['u-mom'], editedAt: at(11) };
    h.handlers().event(C1, { seq: 2, kind: 'updated', message: edited });
    await flush();
    h.handlers().event(C1, { seq: 3, kind: 'updated', message: { ...edited, reactions: [] } });
    await flush();
    expect(d.notes).toEqual([{ c: C1, title: 'Gia đình', body: 'Minh đã nhắc đến bạn: xuống ăn cơm' }]);
  });

  it('PLT-12: announces, after reconnecting, a mention that arrived in a muted group meanwhile', async () => {
    const d = fakeDesktop();
    const message = named(3);
    let list = [family({ lastSeq: 2 })];
    const h = startChat(root(), {
      chats: [], desktop: d.desktop,
      api: {
        conversations: vi.fn(async () => ok(structuredClone(list))), blocks: vi.fn(async () => ok([])),
        history: vi.fn(async () => ok({ messages: [message], hasMore: false, lastSeq: 3 })),
      },
    });
    await flush();
    h.handlers().state(true);
    await flush();
    list = [{ ...withLast(message), ...family({ lastSeq: 3, unread: 1, mentioned: true, firstMentionSeq: 3, firstMentionId: message.id }), lastMessage: withLast(message).lastMessage }];
    h.handlers().state(false);
    h.handlers().state(true);
    await flush();
    expect(d.notes).toEqual([{ c: C1, title: 'Gia đình', body: 'Minh đã nhắc đến bạn: xuống ăn cơm' }]);
  });
});

describe('chat: account news and friend requests on the desktop', () => {
  const notice = (id: string, kind: AccountNotice['kind'] = 'sign_in'): AccountNotice => ({ id, kind, device: 'Firefox', at: at(10) });
  const lists = (...incoming: string[]): FriendLists => ({ friends: [], outgoing: [], incoming: incoming.map((gomId) => ({ id: `p-${gomId}`, gomId, displayName: `Bác ${gomId}`, createdAt: at(9) })) });

  async function start(level: Level = 'words', visible = false) {
    const d = fakeDesktop(level);
    const state = { notices: [notice('old', 'password_changed')], friends: lists('a') };
    const h = startChat(root(), {
      desktop: d.desktop,
      api: { accountNotices: vi.fn(async () => ok(structuredClone(state.notices))), friends: vi.fn(async () => ok(structuredClone(state.friends))) },
    });
    h.visible.value = visible;
    await flush();
    return { d, h, state };
  }

  it('PLT-34: announces a new sign-in once, and not the cards that were already waiting', async () => {
    const { d, h, state } = await start();
    expect(d.notes).toEqual([]);
    state.notices = [notice('new'), ...state.notices];
    h.handlers().notices!();
    await flush();
    h.handlers().notices!();
    await flush();
    expect(d.notes).toEqual([{ c: 'account', title: 'Gom', body: 'Đăng nhập mới: Firefox' }]);
  });

  it('PLT-34: announces a friend request, also one that came while the page was away', async () => {
    const { d, h, state } = await start();
    state.friends = lists('a', 'b');
    h.handlers().state(true);   // back again: no frame told of it
    await flush();
    expect(d.notes).toEqual([{ c: 'requests', title: 'Gom', body: 'Bác b muốn kết bạn với bạn' }]);
  });

  it('FRD-18: raises nothing for a request asked again within the hour', async () => {
    const { d, h, state } = await start();
    state.friends = lists('a', 'b');
    state.friends.incoming[1]!.quiet = true;
    h.handlers().friends!();
    await flush();
    expect(d.notes).toEqual([]);
  });

  it('PLT-34: names nobody in a friend request at the "nothing" level', async () => {
    const { d, h, state } = await start('nothing');
    state.friends = lists('a', 'b');
    h.handlers().friends!();
    await flush();
    expect(d.notes).toEqual([{ c: 'requests', title: 'Gom', body: 'Có người muốn kết bạn với bạn' }]);
  });

  it('PLT-34: raises nothing while the window is in front', async () => {
    const { d, h, state } = await start('words', true);
    state.notices = [notice('new'), ...state.notices];
    state.friends = lists('a', 'b');
    h.handlers().notices!();
    h.handlers().friends!();
    await flush();
    expect(d.notes).toEqual([]);
  });

  it('PLT-34: a clicked request notice opens Contacts', async () => {
    const { d, h } = await start();
    d.click('requests');
    expect(h.go).toHaveBeenCalledWith('/friends');
  });
});

describe('chat: the owner\'s news on the desktop', () => {
  const asks = (gomId: string, refused = false) => ({ gomId, displayName: `Cô ${gomId}`, note: 'bí mật', requestedAt: at(9), refused });
  const letter = (id: string) => ({ id, body: 'chữ riêng', replyTo: null, createdAt: at(9) });

  async function start(level: Level = 'words', isOwner = true) {
    const d = fakeDesktop(level);
    const state = { requests: [asks('cu')], messages: [letter('m1')] };
    const h = startChat(root(), {
      desktop: d.desktop,
      api: {
        me: vi.fn(async () => ok({ ...me, isOwner })),
        signUpRequests: vi.fn(async () => ok({ open: true, requests: structuredClone(state.requests) })),
        contactMessages: vi.fn(async () => ok({ messages: structuredClone(state.messages) })),
      },
    });
    h.visible.value = false;
    await flush();
    return { d, h, state };
  }

  it('PLT-35: announces a new request to join once, with the name and never the note, and not what was waiting', async () => {
    const { d, h, state } = await start();
    expect(d.notes).toEqual([]);
    state.requests = [asks('moi'), ...state.requests];
    h.handlers().owner!();
    await flush();
    h.handlers().owner!();
    await flush();
    expect(d.notes).toEqual([{ c: 'join-requests', title: 'Gom', body: 'Cô moi xin tham gia Gom' }]);
  });

  it('PLT-35: announces a contact message without its words, also one that came while the page was away', async () => {
    const { d, h, state } = await start();
    state.messages = [letter('m2'), ...state.messages];
    h.handlers().state(true);
    await flush();
    expect(d.notes).toEqual([{ c: 'contact', title: 'Gom', body: 'Có thư liên hệ mới' }]);
  });

  it('PLT-35: names nobody at the "nothing" level, and says nothing of a request already refused', async () => {
    const { d, h, state } = await start('nothing');
    state.requests = [asks('moi'), asks('bo', true), ...state.requests];
    h.handlers().owner!();
    await flush();
    expect(d.notes).toEqual([{ c: 'join-requests', title: 'Gom', body: 'Có người xin tham gia Gom' }]);
  });

  it('PLT-35: tells nobody but the owner, and asks for nothing of the owner\'s for anyone else', async () => {
    const { d, h, state } = await start('words', false);
    state.requests = [asks('moi')];
    h.handlers().owner!();
    await flush();
    expect(d.notes).toEqual([]);
    expect(h.api.signUpRequests).not.toHaveBeenCalled();
  });

  it('PLT-35: a clicked notice opens the owner\'s page for it', async () => {
    const { d, h } = await start();
    d.click('join-requests');
    expect(h.go).toHaveBeenLastCalledWith('/settings/requests');
    d.click('contact');
    expect(h.go).toHaveBeenLastCalledWith('/settings/contact');
  });
});
