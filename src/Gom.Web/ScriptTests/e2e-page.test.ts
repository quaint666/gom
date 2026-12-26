import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, Attachment, ChatMessage, HeldAttachment, Conversation, ReportRequest, Sealed } from '../Scripts/api.js';
import { wrap } from '../Scripts/e2e/page.js';
import { pictureInfo } from '../Scripts/e2e/pictureinfo.js';
import type { Noted } from '../Scripts/chat/model.js';
import { C1, chat, msg, startChat } from './chat-harness.js';
import { owner, Server, session } from './e2e-harness.js';
import { flush, ok } from './helpers.js';
import { openBlob } from '../Scripts/e2e/blob.js';
import { fromBase64 } from '../Scripts/keys/crypto.js';
import { png, webp } from './picture-fixtures.js';
import { vector } from './mp4-fixtures.js';

const UNREADABLE = 'không mở được';

/** Alice's and Bob's pages over one server, which keeps the messages of one chat as it is sent them. */
function pages() {
  const server = new Server();
  const [alice, bob] = [owner(server, 'alice'), owner(server, 'bob')];
  const stored: ChatMessage[] = [];
  const reported: ReportRequest[] = [];
  /** The uploads as the server keeps them: bytes it cannot read. */
  const held = new Map<string, Uint8Array<ArrayBuffer>>();
  const kinds = new Map<string, Attachment['kind']>();
  const uploads = {
    uploadSealed: vi.fn(async (_c: string, kind: Attachment['kind'], sealed: Blob) => {
      kinds.set(`77777777-7777-4777-8777-${String(held.size).padStart(12, '0')}`, kind);
      const id = `77777777-7777-4777-8777-${String(held.size).padStart(12, '0')}`;
      held.set(id, new Uint8Array(await sealed.arrayBuffer()));
      return ok({ id, kind, name: '', size: sealed.size, width: null, height: null });
    }),
    setPoster: vi.fn(async (id: string, small: Blob) => { held.set(`${id}/thumb`, new Uint8Array(await small.arrayBuffer())); return ok(undefined); }),
    sealedBytes: vi.fn(async (id: string, small: boolean) => ok(held.get(small ? `${id}/thumb` : id)!)),
    upload: vi.fn(),
    media: vi.fn(async () => ok({
      items: stored.flatMap((m) => (m.attachments ?? []).map((attachment) => ({ attachment, messageId: m.id, seq: m.seq, createdAt: m.createdAt, sender: m.sender, body: '' }))),
      hasMore: false, messages: stored.map((m) => ({ id: m.id, clientId: m.clientId, sealed: m.sealed! })),
    })),
  };
  const draw = async (_source: Blob, edge: number) => ({ bytes: webp(edge, 1), type: 'image/webp', width: edge, height: 1 });
  const list = (): Conversation[] => {
    const last = stored.at(-1);
    return [chat('c', 'Kia', last === undefined ? {} : { lastMessage: { seq: last.seq, body: '', createdAt: last.createdAt, sender: last.sender, clientId: last.clientId, sealed: last.sealed! } })];
  };
  const page = (id: string, device: ReturnType<typeof session>) => {
    const plain = {
      conversations: vi.fn(async () => ok(list())),
      history: vi.fn(async () => ok({ messages: structuredClone(stored), hasMore: false, lastSeq: stored.length })),
      send: vi.fn(),
      sendSealed: vi.fn(async (_c: string, clientId: string, sent: Omit<Sealed, 'device'>, replyTo?: string, attachments?: string[]) => {
        const message: ChatMessage = { ...msg(stored.length + 1, 'mom', '', undefined, 'c'), clientId, sender: { id, displayName: id }, sealed: { ...sent, device: device.id, replyTo: replyTo ?? null } };
        // As the server lists a sealed upload: its kind and the bytes it holds, no name and no shape.
        if (attachments) message.attachments = attachments.map((a) => ({ id: a, kind: kinds.get(a) ?? 'image', name: '', size: 32, width: null, height: null }));
        stored.push(message);
        return ok(structuredClone(message));
      }),
      report: vi.fn(async (what: ReportRequest) => { reported.push(what); return ok(undefined); }),
      ...uploads,
    };
    return { plain, ...wrap(plain as unknown as Api, device, UNREADABLE, undefined, draw) };
  };
  const [a, b] = [session(server, alice), session(server, bob)];
  /** Bob sets up only now, with a device that publishes what it needs. */
  const comeLate = async () => { await session(server, owner(server, 'bob')).start(); };
  return { server, stored, held, reported, a: page('alice', a), b: page('bob', b), start: () => b.start(), comeLate };
}

describe('the page of an encrypted chat', () => {
  it('E2E-38: sends nothing readable, and the other side reads the words in the thread and the list', async () => {
    const p = pages();
    await p.start();
    const sent = await p.a.api.send('c', 'k1', 'chào Bình');
    expect(sent.ok && sent.data.body).toBe('chào Bình');
    expect(p.a.plain.send).not.toHaveBeenCalled();
    expect(JSON.stringify(p.stored)).not.toContain('chào');
    const read = await p.b.api.history('c');
    expect(read.ok && read.data.messages.map((m) => m.body)).toEqual(['chào Bình']);
    const chats = await p.b.api.conversations();
    expect(chats.ok && chats.data[0]!.lastMessage!.body).toBe('chào Bình');
  });

  const photo = { id: '55555555-5555-4555-8555-555555555555', k: 'A'.repeat(43) + '=', sha: 'B'.repeat(43) + '=', n: 16, kind: 'image' as const, name: 'biển.webp', w: 40, h: 30 };

  it('E2E-73: a file’s key, name and shape travel only inside the message, and the other side reads them there', async () => {
    const p = pages();
    await p.start();
    const sent = await p.a.api.sendFiles('c', 'k1', 'ảnh đây', [photo]);
    expect(sent.ok && sent.data.attachments![0]).toMatchObject({ name: 'biển.webp', size: 16, sealed: photo });
    expect(p.a.plain.sendSealed.mock.calls[0]![4]).toEqual([photo.id]);
    for (const secret of [photo.k, photo.sha, 'biển']) expect(JSON.stringify(p.a.plain.sendSealed.mock.calls)).not.toContain(secret);
    const read = await p.b.api.history('c');
    expect(read.ok && read.data.messages[0]!.body).toBe('ảnh đây');
    expect(read.ok && read.data.messages[0]!.attachments).toEqual([{ id: photo.id, kind: 'image', name: 'biển.webp', size: 16, width: 40, height: 30, durationMs: null, animated: false, sealed: photo }]);
  });

  it('E2E-98: shows the words, and nothing to open a file with, when the message does not describe it', async () => {
    const p = pages();
    await p.start();
    await p.a.api.sendFiles('c', 'k1', 'chữ', [photo]);
    p.stored[0]!.attachments![0]!.id = '66666666-6666-4666-8666-666666666666';
    const read = await p.b.api.history('c');
    expect(read.ok && read.data.messages[0]!.body).toBe('chữ');
    expect(read.ok && read.data.messages[0]!.attachments![0]).toEqual({ ...p.stored[0]!.attachments![0], sealed: null });
  });

  it('E2E-38: files sealed for an encrypted chat are never sent to one that is not', async () => {
    const plain = { conversations: async () => ok([chat('g', 'Nhóm', { kind: 'group' })]), send: vi.fn(), sendSealed: vi.fn() };
    const device = { seal: vi.fn() };
    const page = wrap(plain as unknown as Api, device as never, UNREADABLE);
    expect(await page.api.sendFiles('g', 'k1', 'a', [photo])).toMatchObject({ ok: false, error: 'chat_encrypted' });
    expect(plain.send).not.toHaveBeenCalled();
    expect(plain.sendSealed).not.toHaveBeenCalled();
    expect(device.seal).not.toHaveBeenCalled();
  });

  it('E2E-73: a picture goes up sealed, with a small version under a key of its own, and the other side opens both', async () => {
    URL.createObjectURL = (blob: Blob) => `blob:${blob.type}:${blob.size}`;
    const p = pages();
    await p.start();
    const up = await p.a.api.upload('c', new File([png(9, 9)], 'biển.png'), () => undefined);
    if (!up.ok) throw new Error(up.error);
    const ref = (up.data as HeldAttachment).sealed!;
    expect(up.data).toMatchObject({ name: 'biển.webp', width: 1600, height: 1 });
    expect(ref.t!.k).not.toBe(ref.k);
    expect(p.a.plain.upload).not.toHaveBeenCalled();
    expect(p.a.plain.uploadSealed.mock.calls[0]!.slice(0, 2)).toEqual(['c', 'image']);
    // What the server holds is no picture, and is as long as its bytes and their tags.
    expect([...p.held.values()].map((b) => [pictureInfo(b), b.length])).toEqual([[null, ref.n + 16], [null, ref.t!.n + 16]]);
    await p.a.api.sendFiles('c', 'k1', 'xem', [ref]);
    const read = await p.b.api.history('c');
    const got = read.ok ? read.data.messages[0]!.attachments![0]! : null;
    p.b.files.url(got!, false);
    p.b.files.url(got!, true);
    await vi.waitFor(() => expect([p.b.files.url(got!, false), p.b.files.url(got!, true)]).toEqual([`blob:image/webp:${ref.n}`, `blob:image/webp:${ref.t!.n}`]));
    // The panel's list reads the same from the messages listed with it.
    const media = await p.b.api.media('c', 'image');
    expect(media.ok && media.data.items[0]).toMatchObject({ body: 'xem', attachment: { name: 'biển.webp', sealed: ref } });
  });

  it('E2E-77: a file goes up sealed, under no name the server sees, and the other side opens it when asked', async () => {
    URL.createObjectURL = (blob: Blob) => `blob:${blob.type}:${blob.size}`;
    const p = pages();
    await p.start();
    const up = await p.a.api.upload('c', new File(['%PDF-1.7 ..............'], 'sổ.pdf'), () => undefined);
    if (!up.ok) throw new Error(up.error);
    expect(p.a.plain.uploadSealed.mock.calls[0]![1]).toBe('file');
    expect(p.a.plain.upload).not.toHaveBeenCalled();
    expect(p.a.plain.setPoster).not.toHaveBeenCalled();
    await p.a.api.sendFiles('c', 'k1', '', [(up.data as HeldAttachment).sealed!]);
    const read = await p.b.api.history('c');
    const got = read.ok ? read.data.messages[0]!.attachments![0]! : null;
    expect(got).toMatchObject({ name: 'sổ.pdf', size: 23 });
    expect(await p.b.files.open(got!)).toEqual({ url: 'blob:application/octet-stream:23', type: 'application/octet-stream' });
  });

  it('E2E-10: a video goes up cleaned of where and when, its still picture sealed beside it', async () => {
    URL.createObjectURL = (blob: Blob) => `blob:${blob.type}:${blob.size}`;
    const p = pages();
    await p.start();
    const clip = vector('a phone video');
    const up = await p.a.api.upload('c', new File([clip.given], 'clip.mp4', { type: 'video/mp4' }), () => undefined, new Blob([png(4, 4)]));
    if (!up.ok) throw new Error(up.error);
    const ref = (up.data as HeldAttachment).sealed!;
    expect(up.data).toMatchObject({ kind: 'video', width: 720, height: 1280, durationMs: 4200 });
    const sealed = p.held.get(ref.id)!;
    expect(await openBlob(sealed, fromBase64(ref.k), fromBase64(ref.sha), ref.n)).toEqual(clip.client);
    const small = await openBlob(p.held.get(`${ref.id}/thumb`)!, fromBase64(ref.t!.k), fromBase64(ref.t!.sha), ref.t!.n);
    expect(small).toEqual(webp(400, 1));
  });

  it('E2E-10: a video its location cannot be taken out of sends nothing', async () => {
    const p = pages();
    await p.start();
    const webm = new File([Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4)], 'clip.webm', { type: 'video/webm' });
    expect(await p.a.api.upload('c', webm, () => undefined)).toMatchObject({ ok: false, error: 'location_stays' });
    expect(p.a.plain.uploadSealed).not.toHaveBeenCalled();
    expect(p.a.plain.upload).not.toHaveBeenCalled();
  });

  it('E2E-48: says a message that was altered on the way cannot be opened', async () => {
    const p = pages();
    await p.start();
    await p.a.api.send('c', 'k1', 'đúng');
    p.stored[0]!.clientId = 'another';
    const read = await p.b.api.history('c');
    expect(read.ok && read.data.messages[0]!.body).toBe(UNREADABLE);
  });

  it('E2E-56: only opening the chat hands a friend who came late the earlier keys', async () => {
    const p = pages();
    p.server.people.set('bob', { id: 'bob', accountKey: null, retiredKeys: [], devices: [] });
    await p.a.api.send('c', 'k1', 'trước');
    await p.comeLate();
    await p.a.api.history('c');
    await vi.waitFor(() => expect(p.server.handed.map((h) => h.to)).toContain('bob'));
  });

  it('E2E-40: refuses a file into it before anything is sent', async () => {
    const p = pages();
    expect(await p.a.api.send('c', 'k1', '', undefined, ['file-1'])).toMatchObject({ ok: false, error: 'chat_encrypted' });
    expect(p.a.plain.send).not.toHaveBeenCalled();
    expect(p.stored).toEqual([]);
  });

  it('E2E-52: a report of a message carries the key that opens it', async () => {
    const p = pages();
    await p.start();
    await p.a.api.send('c', 'k1', 'xấu');
    const read = await p.b.api.history('c');
    const id = read.ok ? read.data.messages[0]!.id : '';
    await p.b.api.report({ conversationId: 'c', messageId: id });
    expect(p.reported[0]!.messageKey).toMatch(/^[A-Za-z0-9+/]{43}=$/);
  });

  it('E2E-62: says of each opened message which words a notification may show: none when it cannot be opened', async () => {
    const p = pages();
    await p.start();
    await p.a.api.send('c', 'k1', 'đ'.repeat(101));
    const words = async () => {
      const [thread, chats] = [await p.b.api.history('c'), await p.b.api.conversations()];
      return [thread.ok && thread.data.messages[0], chats.ok && chats.data[0]!.lastMessage] as Noted[];
    };
    expect((await words()).map((m) => m.noteWords)).toEqual(['đ'.repeat(100), 'đ'.repeat(100)]);
    p.stored[0]!.clientId = 'another';
    expect((await words()).map((m) => m.noteWords)).toEqual([null, null]);
  });

  it('E2E-63: lets no notification show the words of a sender only the server vouches for', async () => {
    const sealed = { keyNumber: 1, device: 'd', ciphertext: '', signature: '' };
    const plain = { history: async () => ok({ messages: [{ ...msg(1, 'mom', ''), sealed }], hasMore: false, lastSeq: 1 }) };
    const session = { open: async () => ({ text: 'của ai', unchecked: true as const }), sync: async () => undefined };
    const read = await wrap(plain as unknown as Api, session as never, UNREADABLE).api.history('c');
    expect(read.ok && read.data.messages[0]).toMatchObject({ body: 'của ai', unchecked: true, noteWords: null });
  });

  it('E2E-38: live messages are handed on opened, in the order they came', async () => {
    const p = pages();
    await p.start();
    await p.a.api.send('c', 'k1', 'một');
    await p.a.api.send('c', 'k2', 'hai');
    const heard: string[] = [];
    const live = p.b.live({ event: (_c: string, e: { message: ChatMessage }) => heard.push(e.message.body) } as never);
    for (const m of p.stored) live.event('c', { seq: m.seq, kind: 'created', message: structuredClone(m) });
    await vi.waitFor(() => expect(heard).toEqual(['một', 'hai']));
  });
});

describe('what an encrypted chat offers', () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });
  const recordVoice = vi.fn();
  const open = async (encrypted: boolean) => {
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'mom', 'chào')] }, encrypted, recordVoice });
    await flush();
    root.querySelector<HTMLButtonElement>('[data-msg="id1"] button[data-menu]')!.click();
    await flush();
  };

  it('E2E-51: no edit is offered in one', async () => {
    await open(true);
    expect(root.querySelector('button[data-edit]')).toBeNull();
    expect(root.querySelector('button[data-recall]')).not.toBeNull();
  });

  it('E2E-77: pictures, videos, files and voice messages are offered there as elsewhere', async () => {
    await open(true);
    expect(root.querySelector<HTMLInputElement>('input[name="gallery"]')!.accept).toBe('image/*,video/*');
    for (const control of ['[data-voice]', 'input[name="files"]']) expect(root.querySelector(control), control).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-plus]')!.click();
    await flush();
    expect([...root.querySelectorAll('.attach-menu [role="menuitem"]')]).toHaveLength(2);
  });

  // no requirement: the control for the test above, that these are there without encryption
  it('are all offered without encryption', async () => {
    await open(false);
    for (const control of ['[data-plus]', 'input[type="file"]', 'button[data-edit]']) expect(root.querySelector(control), control).not.toBeNull();
  });
});
