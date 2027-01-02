import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, ChatMessage, HeldAttachment } from '../Scripts/api.js';
import { wrap } from '../Scripts/e2e/page.js';
import { pictureInfo } from '../Scripts/e2e/pictureinfo.js';
import type { Noted } from '../Scripts/chat/model.js';
import { C1, chat, msg, startChat } from './chat-harness.js';
import { pages, UNREADABLE } from './e2e-pages-harness.js';
import { flush, ok } from './helpers.js';
import { openBlob } from '../Scripts/e2e/blob.js';
import { fromBase64 } from '../Scripts/keys/crypto.js';
import { png, webp } from './picture-fixtures.js';
import { vector } from './mp4-fixtures.js';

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

  // Without the list the page cannot tell a one-to-one chat from the notice board, so nothing may go until it can.
  it('E2E-38: nothing readable is sent while the server does not say what kind of chat it is', async () => {
    const p = pages();
    await p.start();
    p.a.plain.conversations.mockResolvedValue({ ok: false, status: 500, error: 'server' } as never);
    const search = vi.fn();
    Object.assign(p.a.plain, { search });
    const page = wrap(p.a.plain as unknown as Api, null, UNREADABLE);
    await page.api.send('c', 'k1', 'bí mật');
    await page.api.sendSticker('c', 'k2', '1f600');
    await page.api.upload('c', new File(['bí mật'], 'mật.txt'), () => undefined);
    await page.api.search('c', 'bí mật');
    expect([p.a.plain.send.mock.calls, p.a.plain.upload.mock.calls, search.mock.calls]).toEqual([[], [], []]);
  });

  it('E2E-38: a chat this device has sealed in is not written to readably because the server now calls it the notice board', async () => {
    const p = pages();
    await p.start();
    await p.a.api.send('c', 'k1', 'một');
    p.a.plain.conversations.mockResolvedValue(ok([chat('c', 'Kia', { kind: 'announce' })]));
    await p.a.api.conversations();
    await p.a.api.send('c', 'k2', 'bí mật');
    expect(p.a.plain.send).not.toHaveBeenCalled();
  });

  it('E2E-38: a chat read on this device before is not written to readably after a reload, whatever the server calls it', async () => {
    const p = pages();
    await p.start();
    await p.a.api.send('c', 'k1', 'một');
    await p.b.api.history('c');
    p.b.plain.conversations.mockResolvedValue(ok([chat('c', 'Kia', { kind: 'announce' })]));
    const reloaded = wrap(p.b.plain as unknown as Api, p.b.session, UNREADABLE);
    await reloaded.api.send('c', 'k2', 'bí mật');
    expect(p.b.plain.send).not.toHaveBeenCalled();
  });

  it('E2E-38: neither a reaction nor an edit goes readably while the kind of chat is unknown', async () => {
    const p = pages();
    await p.start();
    const down = { ok: false, status: 500, error: 'server' } as never;
    p.a.plain.conversations.mockResolvedValue(down);
    const react = vi.fn(), edit = vi.fn();
    Object.assign(p.a.plain, { react, edit });
    const page = wrap(p.a.plain as unknown as Api, null, UNREADABLE);
    await page.api.react('c', 'm1', '👍');
    await page.api.edit('c', 'm1', 'bí mật');
    expect([react.mock.calls, edit.mock.calls]).toEqual([[], []]);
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
    const plain = { conversations: async () => ok([chat('g', 'Thông báo', { kind: 'announce' })]), send: vi.fn(), sendSealed: vi.fn() };
    const device = { seal: vi.fn(), sealedHere: async () => false };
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

  it('E2E-41: no edit is offered of a message that was sent readable', async () => {
    await open(true);
    expect(root.querySelector('button[data-edit]')).toBeNull();
    expect(root.querySelector('button[data-recall]')).not.toBeNull();
  });

  it('E2E-77: what was sent sealed is offered to be edited, from its menu and with the up arrow', async () => {
    const sealedOne = { ...msg(1, 'mom', 'chào'), sealed: { keyNumber: 1, device: 'd', ciphertext: '', signature: '' } };
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [sealedOne] }, encrypted: true });
    await flush();
    root.querySelector<HTMLTextAreaElement>('.composer textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    await flush();
    expect(root.querySelector('[data-editbar]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-cancel-edit]')!.click();
    root.querySelector<HTMLButtonElement>('[data-msg="id1"] button[data-menu]')!.click();
    await flush();
    expect(root.querySelector('button[data-edit]')).not.toBeNull();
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
