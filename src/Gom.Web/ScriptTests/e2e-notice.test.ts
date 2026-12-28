/** An encrypted message in a browser's notification: the real service worker over the real opening, with a pretend server. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../Scripts/api.js';
import { createNotice } from '../Scripts/e2e/notice.js';
import { toBase64 } from '../Scripts/keys/crypto.js';
import type { KeyStore, Kept } from '../Scripts/keys/store.js';
import { owner, Server, session } from './e2e-harness.js';
import { msg } from './chat-harness.js';
import { worker } from './sw-harness.js';

const C = '3f2b8c1e-0000-4000-8000-000000000001';
const M = '3f2b8c1e-0000-4000-8000-000000000002';
/** A thread of the group C: it has no keys of its own. */
const T = '3f2b8c1e-0000-4000-8000-000000000003';

interface Given {
  content?: { text: string } | { sticker: string };
  revision?: number;
  /** Bob's page has read an earlier message, so this browser holds the key and Alice's pin. */
  read?: boolean;
  /** The new message is in a thread of the chat, which the chat list names. */
  thread?: boolean;
}

/** Alice writes to Bob; Bob's browser gets the push for it, with Gom closed. */
async function pushed({ content = { text: 'chiều về ăn cơm' }, read = true, revision, thread = false }: Given = {}) {
  const at = thread ? T : C;
  const server = new Server();
  const [alice, bob] = [owner(server, 'alice'), owner(server, 'bob')];
  const [a, b] = [session(server, alice), session(server, bob)];
  await b.start();
  a.adopt(T, C);
  b.adopt(T, C);
  const seal = async (clientId: string, said: Given['content'] & object, edit = 0, chat = C) => {
    const out = await a.seal(chat, clientId, said, undefined, undefined, edit);
    if (!('sealed' in out) ) throw new Error('not sealed');
    return { ...out.sealed, device: a.id, replyTo: null, ...(edit === 0 ? {} : { revision: edit }) };
  };
  const first = await seal('k1', { text: 'trước' });
  if (read) await b.open(C, { sender: 'alice', clientId: 'k1' }, first);
  const message: ChatMessage = { ...msg(2, 'mom', ''), id: M, conversationId: at, clientId: 'k2', sender: { id: 'alice', displayName: 'Alice' }, sealed: await seal('k2', content, revision ?? 0, at) };
  const state = { signedIn: true, kept: { userId: 'bob', identity: b.identity } as Kept | null };
  const asked: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    asked.push(url);
    if (!state.signedIn) return new Response('{"error":"unauthorized"}', { status: 401 });
    if (url === '/api/me') return Response.json({ id: 'bob', displayName: 'Bình' });
    if (url === `/api/conversations/${at}/messages?before=3&limit=1`) return Response.json({ messages: [message] });
    if (url === `/api/keys/chats/${C}?after=2147483647`) return Response.json(await server.read(C, 2147483647));
    if (url === '/api/conversations') return Response.json([{ id: C, kind: 'group', threads: [T] }]);
    if (url === `/api/keys/chats/${T}?after=2147483647`) return Response.json({ error: 'not_on_a_thread' }, { status: 400 });
    return new Response(null, { status: 404 });
  });
  const store = { load: async () => state.kept, chats: () => b.kept } as unknown as KeyStore & { chats(id: string): typeof b.kept };
  const note = { c: at, m: M, s: 2, title: 'Alice', body: 'Tin nhắn mới', sealed: { chars: 100, sticker: 'Đã gửi 1 nhãn dán' } };
  const show = async (over: Record<string, unknown> = {}, w = worker([], async () => new Response(null), [], createNotice(fetch, store))) => {
    await w.fire('push', { data: { json: () => ({ ...note, ...over }) } });
    return w.shown.map((s) => s.options['body']);
  };
  return { server, alice, bob, a, b, message, state, asked, fetch, store, note, show };
}

describe('an encrypted message in a browser notification', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('E2E-62: shows the words, opened on this device, and only their first 100 characters', async () => {
    expect(await (await pushed()).show()).toEqual(['chiều về ăn cơm']);
    const long = `${'a'.repeat(99)}👨‍👩‍👧 và nhiều nữa`;
    expect(await (await pushed({ content: { text: long } })).show()).toEqual([`${'a'.repeat(99)}👨‍👩‍👧`]);
  });

  it('THR-15: shows the words of a message in a thread, opened with its group’s keys', async () => {
    expect(await (await pushed({ thread: true })).show()).toEqual(['chiều về ăn cơm']);
  });

  /** What the push of a group's message says stands before the words. */
  const group = (named?: 'you' | 'all') => ({ sealed: { chars: 100, sticker: 'Đã gửi 1 nhãn dán', plain: 'An: ',
    ...(named === undefined ? {} : { named, lead: named === 'you' ? 'An đã nhắc đến bạn: ' : 'An nhắc mọi người: ' }) } });

  it('NOT-2: a group’s says who wrote before the words, and before what a sticker is', async () => {
    expect(await (await pushed()).show(group())).toEqual(['An: chiều về ăn cơm']);
    expect(await (await pushed({ content: { sticker: '1f600' } })).show(group())).toEqual(['An: Đã gửi 1 nhãn dán']);
  });

  it.each([['you', '@Bình ơi', 'An đã nhắc đến bạn: @Bình ơi'], ['all', '@all ơi', 'An nhắc mọi người: @all ơi']] as const)(
    'MSG-23: words it as naming %s when the words hold that', async (named, text, shown) => {
      expect(await (await pushed({ content: { text } })).show(group(named))).toEqual([shown]);
    });

  it.each(['you', 'all'] as const)('MSG-23: does not word it as naming %s when the words do not hold it', async (named) => {
    expect(await (await pushed({ content: { text: '@Bìnhh ơi' } })).show(group(named))).toEqual(['An: @Bìnhh ơi']);
  });

  it('E2E-62: says a sticker was sent, as for a readable one (NOT-2)', async () => {
    expect(await (await pushed({ content: { sticker: '1f600' } })).show()).toEqual(['Đã gửi 1 nhãn dán']);
  });

  it('NOT-2: says what kind of files came when an encrypted message has no words', async () => {
    const p = await pushed({ content: { text: '' } });
    expect(await p.show({ body: 'Đã gửi 1 ảnh' })).toEqual(['Đã gửi 1 ảnh']);
  });

  it('E2E-41: shows no words of a revision older than one this device has seen', async () => {
    const p = await pushed({ revision: 1 });
    await p.b.kept.put(`rev:${C}:alice:k2`, { n: 2 });
    expect(await p.show()).toEqual(['Tin nhắn mới']);
  });

  it('E2E-62: a push that does not ask for the words (a level below "words", or words hidden) opens nothing', async () => {
    const p = await pushed();
    expect(await p.show({ sealed: null })).toEqual(['Tin nhắn mới']);
    expect(p.asked).toEqual([]);
  });

  it('E2E-62: says only there is a new message when this browser never read the chat (no key, nobody pinned)', async () => {
    expect(await (await pushed({ read: false })).show()).toEqual(['Tin nhắn mới']);
  });

  it('E2E-62: says only there is a new message without the content key it was sealed under', async () => {
    const p = await pushed();
    await p.b.kept.put(`key:${C}:${p.message.sealed!.keyNumber}`, undefined);
    expect(await p.show()).toEqual(['Tin nhắn mới']);
  });

  it('E2E-62: does not trust a sender this device has pinned no key for', async () => {
    const p = await pushed();
    await p.b.kept.put('pin:alice', undefined);
    expect(await p.show()).toEqual(['Tin nhắn mới']);
  });

  it.each([['', false], [' of a verified person', true]])('E2E-62: does not take a changed key%s from the server', async (_, verified) => {
    const p = await pushed();
    const pin = await p.b.kept.get<object>('pin:alice');
    // What this device pinned is another key than the one the sending device is certified under.
    await p.b.kept.put('pin:alice', { ...pin, key: toBase64(new Uint8Array(32)), verified, waiting: p.alice.accountKey });
    expect(await p.show()).toEqual(['Tin nhắn mới']);
  });

  it('E2E-63: says only there is a new message for a sender whose key only the server vouches for', async () => {
    const p = await pushed();
    const pin = await p.b.kept.get<object>('pin:alice');
    await p.b.kept.put('pin:alice', { ...pin, key: toBase64(new Uint8Array(32)), earlier: [] });
    p.server.people.get('alice')!.retiredKeys.push({ publicKey: p.alice.accountKey });
    expect(await p.show()).toEqual(['Tin nhắn mới']);
  });

  it('E2E-62: opens what was signed under a key pinned earlier', async () => {
    const p = await pushed();
    const pin = await p.b.kept.get<object>('pin:alice');
    await p.b.kept.put('pin:alice', { ...pin, key: toBase64(new Uint8Array(32)), earlier: [p.alice.accountKey] });
    expect(await p.show()).toEqual(['chiều về ăn cơm']);
  });

  it('E2E-48: says only there is a new message for one altered on the way', async () => {
    const p = await pushed();
    p.message.clientId = 'another';
    expect(await p.show()).toEqual(['Tin nhắn mới']);
  });

  it('E2E-15: says only there is a new message once signed out', async () => {
    const p = await pushed();
    p.state.signedIn = false;
    expect(await p.show()).toEqual(['Tin nhắn mới']);
  });

  it('E2E-15: says only there is a new message once the keys are wiped', async () => {
    const p = await pushed();
    p.state.kept = null;
    expect(await p.show()).toEqual(['Tin nhắn mới']);
  });

  it('E2E-25: does not use keys set aside, or ones the server no longer holds', async () => {
    const aside = await pushed();
    aside.state.kept = { ...aside.state.kept!, aside: true };
    expect(await aside.show()).toEqual(['Tin nhắn mới']);
    const replaced = await pushed();
    replaced.server.people.get('bob')!.accountKey = toBase64(new Uint8Array(32));
    expect(await replaced.show()).toEqual(['Tin nhắn mới']);
  });

  it('E2E-62: says only there is a new message for one taken back before it could be opened', async () => {
    const p = await pushed();
    p.message.deleted = true;
    expect(await p.show()).toEqual(['Tin nhắn mới']);
  });

  it('E2E-62: a server that does not answer leaves "new message" after 5 seconds', async () => {
    const p = await pushed();
    vi.useFakeTimers();
    const w = worker([], async () => new Response(null), [], createNotice(() => new Promise<Response>(() => undefined), p.store));
    const done = p.show({}, w);
    await vi.advanceTimersByTimeAsync(4999);
    expect(w.shown).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await done).toEqual(['Tin nhắn mới']);
  });

  it('NOT-5: a message taken back while its words are being opened ends as taken back', async () => {
    const p = await pushed();
    const open = createNotice(p.fetch, p.store);
    let go = (): void => undefined;
    const gate = new Promise<void>((done) => { go = done; });
    const w = worker([], async () => new Response(null), [], async (asked) => { await gate; return open(asked); });
    const first = p.show({}, w);
    const recall = w.fire('push', { data: { json: () => ({ c: C, m: M, title: 'Alice', body: 'Tin nhắn đã được thu hồi', recalled: true }) } });
    go();
    await Promise.all([first, recall]);
    expect(w.shown.at(-1)!.options['body']).toBe('Tin nhắn đã được thu hồi');
  });

  it('NOT-9: opens nothing for the conversation being looked at', async () => {
    const p = await pushed();
    const looking = { url: `https://gom.test/c/${C}`, focus: async () => null, focused: true, visibilityState: 'visible' };
    await p.show({}, worker([looking], async () => new Response(null), [], createNotice(p.fetch, p.store)));
    expect(p.asked).toEqual([]);
  });

  it('E2E-62: still notifies when the worker could not load the opener', async () => {
    const p = await pushed();
    expect(await p.show({}, worker())).toEqual(['Tin nhắn mới']);
  });
});
