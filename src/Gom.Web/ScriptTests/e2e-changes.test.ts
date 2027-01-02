/** Edits, reactions and forwarding in an encrypted chat, and what is drawn of a sticker there. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, Attachment, ChatMessage, HeldAttachment, User } from '../Scripts/api.js';
import { wrap } from '../Scripts/e2e/page.js';
import { openReaction, sealReaction } from '../Scripts/e2e/reaction.js';
import { fromBase64, type Bytes } from '../Scripts/keys/crypto.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { NOT_OFFERED, STICKERS } from '../Scripts/stickers.js';
import { pages, UNREADABLE } from './e2e-pages-harness.js';
import { msg } from './chat-harness.js';
import { ok } from './helpers.js';
import { png } from './picture-fixtures.js';

/** A chat with one message from Alice, read by Bob. */
async function said(words = 'chào') {
  const p = pages();
  await p.start();
  const sent = await p.a.api.send('c', 'k1', words);
  if (!sent.ok) throw new Error(sent.error);
  const read = async (who = p.b) => {
    const got = await who.api.history('c');
    if (!got.ok) throw new Error(got.error);
    return got.data.messages;
  };
  await read();
  return { p, id: sent.data.id, read };
}

beforeEach(() => { URL.createObjectURL = (blob: Blob) => `blob:${blob.type}:${blob.size}`; });

describe('an edit in an encrypted chat', () => {
  it('E2E-41: goes sealed under the next revision, and the other side reads the new words', async () => {
    const { p, id, read } = await said();
    expect(await p.a.api.edit('c', id, 'chào cả nhà')).toMatchObject({ ok: true });
    expect((await read())[0]!.body).toBe('chào cả nhà');
    // Its own device hears of the change as the others do.
    await read(p.a);
    await p.a.api.edit('c', id, 'chào');
    expect(p.a.plain.edit.mock.calls.map((c) => (c[2] as { revision: number }).revision)).toEqual([1, 2]);
    expect(JSON.stringify(p.a.plain.edit.mock.calls)).not.toContain('chào');
  });

  it('E2E-41: refuses a revision lower than one this device has seen', async () => {
    const { p, id, read } = await said('một');
    const first = structuredClone(p.stored[0]!.sealed!);
    await p.a.api.edit('c', id, 'hai');
    expect((await read())[0]!.body).toBe('hai');
    p.stored[0]!.sealed = first;
    expect((await read())[0]!.body).toBe(UNREADABLE);
  });

  it('E2E-77: keeps the message’s files, sealed again beside the new words', async () => {
    const p = pages();
    await p.start();
    const up = await p.a.api.upload('c', new File(['%PDF-1.7 ....'], 'sổ.pdf'), () => undefined);
    if (!up.ok) throw new Error(up.error);
    const sent = await p.a.api.sendFiles('c', 'k1', 'cũ', [(up.data as HeldAttachment).sealed!]);
    if (!sent.ok) throw new Error(sent.error);
    await p.a.api.edit('c', sent.data.id, 'mới');
    const got = await p.b.api.history('c');
    expect(got.ok && got.data.messages[0]).toMatchObject({ body: 'mới', attachments: [{ name: 'sổ.pdf', sealed: (up.data as HeldAttachment).sealed }] });
  });

  it('E2E-41: sends nothing for a message that does not open on this device', async () => {
    const { p, id } = await said();
    p.stored[0]!.sealed!.signature = p.stored[0]!.sealed!.signature.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
    await p.a.api.history('c');
    expect(await p.a.api.edit('c', id, 'khác')).toMatchObject({ ok: false, error: 'not_editable' });
    expect(p.a.plain.edit).not.toHaveBeenCalled();
  });
});

describe('a reaction in an encrypted chat', () => {
  const emoji = async (who: () => Promise<ChatMessage[]>) => (await who())[0]!.reactions ?? [];

  it('E2E-78: is sent sealed, the same length whichever it is, and the other side sees it', async () => {
    const { p, id, read } = await said();
    for (const one of ['❤️', '👍']) await p.a.api.react('c', id, one);
    const sent = p.a.plain.react.mock.calls.map((c) => c[2] as { sealed: string });
    expect(sent.map((s) => fromBase64(s.sealed).length)).toEqual([44, 44]);
    expect(JSON.stringify(sent)).not.toContain('👍');
    expect(await emoji(read)).toEqual([{ emoji: '👍', users: [{ id: 'alice', displayName: 'alice' }] }]);
  });

  it('E2E-78: is not shown when it was moved to another message or given to another person', async () => {
    const { p, id, read } = await said();
    await p.a.api.react('c', id, '👍');
    const real = p.stored[0]!.sealedReactions![0]!;
    p.stored[0]!.sealedReactions = [{ ...real, user: { id: 'bob', displayName: 'bob' } }];
    expect(await emoji(read)).toEqual([]);
    p.stored[0]!.sealedReactions = [real];
    p.stored[0]!.id = '99999999-9999-4999-8999-999999999999';
    expect(await emoji(read)).toEqual([]);
  });

  const hex = (text: string) => Uint8Array.from(text.match(/../g)!, (b) => parseInt(b, 16)) as Bytes;
  const count = (from: number, n: number) => Uint8Array.from({ length: n }, (_, i) => from + i) as Bytes;
  const about = { chat: '11111111-1111-4111-8111-111111111111', messageId: '44444444-4444-4444-8444-444444444444', reactor: '22222222-2222-4222-8222-222222222222', keyNumber: 3 };
  afterEach(() => { vi.restoreAllMocks(); });

  it('E2E-78: is sealed and signed as the Android app is to do it, byte for byte', async () => {
    vi.spyOn(crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(into: T): T => { (into as unknown as Uint8Array).set(count(0xa0, 12)); return into; });
    const out = await sealReaction(count(0x20, 32), about, '👍', count(0x40, 32));
    expect(out.sealed).toEqual(hex('a0a1a2a3a4a5a6a7a8a9aaab14c6a55041f9dd560c97f5df07f84745ce55271b7eb3f02b802729df18034dba'));
    expect(out.signature).toEqual(hex('8f14eb30ed8ff73fe954e0ecaaf52e7aa844d5cf6b7bb4b83409ef8727c736798adf6349954e1a1911d7db2cde15275e09199fc8b7b6ba0cdf76c4433548e406'));
    expect(await openReaction(count(0x20, 32), about, out.sealed, out.signature, ed25519.getPublicKey(count(0x40, 32)))).toBe('👍');
  });

  it('E2E-78: are shown together by emoji, one for each person, beside readable ones', async () => {
    const { p, id, read } = await said();
    const [alice, bob, carol] = ['alice', 'bob', 'carol'].map((name) => ({ id: name, displayName: name })) as [User, User, User];
    p.stored[0]!.reactions = [{ emoji: '👍', users: [carol] }];
    await p.a.api.react('c', id, '👍');
    await p.b.api.react('c', id, '❤️');
    expect(await emoji(read)).toEqual([{ emoji: '👍', users: [carol, alice] }, { emoji: '❤️', users: [bob] }]);
    await p.b.api.react('c', id, '👍');
    expect(await emoji(read)).toEqual([{ emoji: '👍', users: [carol, alice, bob] }]);
    // Whoever has a readable one is not counted twice.
    p.stored[0]!.reactions = [{ emoji: '❤️', users: [bob, carol] }];
    expect(await emoji(read)).toEqual([{ emoji: '❤️', users: [bob, carol] }, { emoji: '👍', users: [alice] }]);
    // One taken back shows none.
    p.stored[0]!.deleted = true;
    expect((await emoji(read)).flatMap((r) => r.users)).not.toContainEqual(alice);
  });

  // Everybody in the chat holds the key a reaction is sealed under, so only the signature says whose it is.
  it('E2E-78: is not shown when another device signed it, or nobody did', async () => {
    const [key, device] = [count(0x20, 32), ed25519.getPublicKey(count(0x40, 32))];
    const forged = await sealReaction(key, about, '👍', count(0x41, 32));
    expect(await openReaction(key, about, forged.sealed, forged.signature, device)).toBeNull();
    expect(await openReaction(key, about, forged.sealed, new Uint8Array(64), device)).toBeNull();
    const real = await sealReaction(key, about, '👍', count(0x40, 32));
    expect(await openReaction(key, about, real.sealed, forged.signature, device)).toBeNull();
    for (const change of [{ chat: 'another' }, { messageId: 'another' }, { reactor: 'another' }, { keyNumber: 4 }])
      expect(await openReaction(key, { ...about, ...change }, real.sealed, real.signature, device)).toBeNull();
    expect(await openReaction(key, about, real.sealed, real.signature, device)).toBe('👍');
  });

  it('E2E-78: shows only the six, whatever was sealed', async () => {
    const out = await sealReaction(count(0x20, 32), about, '💩', count(0x40, 32));
    expect(await openReaction(count(0x20, 32), about, out.sealed, out.signature, ed25519.getPublicKey(count(0x40, 32)))).toBeNull();
  });
});

describe('an edit or a reaction that cannot be sealed', () => {
  /** Alice's page over a device whose keys answer this, in a chat with one sealed message of hers. */
  async function answering(sealing: object) {
    const { p, id } = await said();
    const waits = vi.fn();
    const device = { sealedHere: async () => false, open: async () => ({ text: 'chào' }), sync: async () => undefined, seal: async () => sealing, sealReaction: async () => sealing };
    const page = wrap(p.a.plain as unknown as Api, device as never, UNREADABLE, waits);
    await page.api.history('c');
    return { p, page, waits, tries: () => Promise.all([page.api.edit('c', id, 'khác'), page.api.react('c', id, '👍')]) };
  }

  it('E2E-45, E2E-59: while a verified person’s changed key waits, neither is sent and the chat says so', async () => {
    const { p, waits, tries } = await answering({ ok: false, why: 'blocked' });
    expect(await tries()).toMatchObject([{ ok: false, error: 'chat_blocked' }, { ok: false, error: 'chat_blocked' }]);
    expect(waits.mock.calls).toEqual([['c'], ['c']]);
    expect([p.a.plain.edit.mock.calls, p.a.plain.react.mock.calls]).toEqual([[], []]);
  });

  it('E2E-46: with keys that cannot be trusted neither is sent, and no approval is asked for', async () => {
    const { p, waits, tries } = await answering({ ok: false, why: 'refused' });
    expect(await tries()).toMatchObject([{ ok: false, error: 'chat_blocked' }, { ok: false, error: 'chat_blocked' }]);
    expect(waits).not.toHaveBeenCalled();
    expect([p.a.plain.edit.mock.calls, p.a.plain.react.mock.calls]).toEqual([[], []]);
  });

  it('E2E-38: on a device without the person’s keys nothing is sent, readable or not', async () => {
    const { p, id } = await said();
    const page = wrap(p.a.plain as unknown as Api, null, UNREADABLE);
    await page.api.history('c');
    expect(await page.api.edit('c', id, 'khác')).toMatchObject({ ok: false, error: 'chat_encrypted' });
    expect(await page.api.react('c', id, '👍')).toMatchObject({ ok: false, error: 'chat_encrypted' });
    expect([p.a.plain.edit.mock.calls, p.a.plain.react.mock.calls]).toEqual([[], []]);
  });

  it('E2E-41: a message that was sent readable is not edited, sealed or not', async () => {
    const { p, id } = await said();
    delete p.stored[0]!.sealed;
    const seal = vi.fn();
    const page = wrap(p.a.plain as unknown as Api, { seal, sealedHere: async () => false, sync: async () => undefined } as never, UNREADABLE);
    await page.api.history('c');
    expect(await page.api.edit('c', id, 'khác')).toMatchObject({ ok: false, error: 'not_editable' });
    expect(seal).not.toHaveBeenCalled();
    expect(p.a.plain.edit).not.toHaveBeenCalled();
  });

  // no requirement: with no answer the person is told of the connection, not of a chat that is closed to them
  it('a server that does not answer is said as that', async () => {
    const { tries } = await answering({ ok: false, status: 0, error: 'network' });
    expect(await tries()).toMatchObject([{ ok: false, error: 'network' }, { ok: false, error: 'network' }]);
  });
});

describe('a sticker in an encrypted chat', () => {
  const drawn = async (code: string) => {
    const p = pages();
    await p.start();
    await p.a.api.sendSticker('c', 'k1', code);
    const got = await p.b.api.history('c');
    return got.ok ? got.data.messages[0]!.sticker ?? got.data.messages[0]!.body : got.error;
  };

  it('MED-11: is drawn when its code is on the list or a custom sticker’s', async () => {
    for (const code of [STICKERS[0]!, NOT_OFFERED[0]!, `c-${'0'.repeat(32)}`]) expect(await drawn(code)).toBe(code);
  });

  it('MED-17: is not drawn when its code is neither: no address is made of it', async () => {
    for (const code of ['../api/me', '1f600.svg?x', 'c-short', 'ffff']) expect(await drawn(code)).toBe(UNREADABLE);
  });

  it('MED-11: is not edited into words', async () => {
    const p = pages();
    await p.start();
    const sent = await p.a.api.sendSticker('c', 'k1', STICKERS[0]!);
    if (!sent.ok) throw new Error(sent.error);
    expect(await p.a.api.edit('c', sent.data.id, 'chữ')).toMatchObject({ ok: false, error: 'not_editable' });
  });

  it('MED-11: and words are not edited into one, nor a sticker into words, by an edit another client made', async () => {
    const { p, read } = await said();
    const words = await p.sealAs('k1', { sticker: STICKERS[0]! }, 1);
    p.stored[0]!.sealed = words;
    expect((await read())[0]!.body).toBe(UNREADABLE);
    await p.a.api.sendSticker('c', 'k2', STICKERS[0]!);
    await read();
    p.stored[1]!.sealed = await p.sealAs('k2', { text: 'chữ' }, 1);
    expect((await read())[1]!.body).toBe(UNREADABLE);
  });
});

describe('passing a file on from or into an encrypted chat', () => {
  const readable: Attachment = { id: '88888888-8888-4888-8888-888888888888', kind: 'file', name: 'sổ.pdf', size: 13, width: null, height: null };
  const PDF = new TextEncoder().encode('%PDF-1.7 ....');
  /** The pages also hold the announcements, which are not encrypted. */
  async function withGroup() {
    const p = pages({ group: true });
    await p.start();
    await p.a.api.conversations();
    p.a.plain.upload.mockImplementation(async () => ok(readable));
    return p;
  }
  const sealedFile = async (p: ReturnType<typeof pages>, file: File) => {
    const up = await p.a.api.upload('c', file, () => undefined);
    if (!up.ok) throw new Error(up.error);
    await p.a.api.sendFiles('c', 'k1', '', [(up.data as HeldAttachment).sealed!]);
    await p.a.api.history('c');
    return up.data as HeldAttachment;
  };

  it('E2E-97: from one, into another: sealed again with a key of its own', async () => {
    const p = await withGroup();
    const source = await sealedFile(p, new File([PDF], 'sổ.pdf'));
    const copy = await p.a.api.copyAttachment('c', source.id);
    expect(copy.ok && (copy.data as HeldAttachment).sealed!.k).not.toBe(source.sealed!.k);
    expect(copy.ok && copy.data.name).toBe('sổ.pdf');
    expect(p.a.plain.copyAttachment).not.toHaveBeenCalled();
    const [first, second] = [...p.held.values()];
    expect(second).not.toEqual(first);
  });

  it('E2E-97: from one, into a readable chat: opened on this device and sent up as the file it is', async () => {
    const p = await withGroup();
    const source = await sealedFile(p, new File([PDF], 'sổ.pdf'));
    expect(await p.a.api.copyAttachment('g', source.id)).toMatchObject({ ok: true, data: readable });
    const [to, file] = p.a.plain.upload.mock.calls[0]! as unknown as [string, File];
    expect([to, file.name, [...new Uint8Array(await file.arrayBuffer())]]).toEqual(['g', 'sổ.pdf', [...PDF]]);
  });

  it('E2E-97: from a readable chat, into one: fetched and sealed here, not copied by the server', async () => {
    const p = await withGroup();
    p.held.set(readable.id, PDF);
    p.stored.push({ ...msg(1, 'mom', '', undefined, 'g'), attachments: [readable] });
    await p.a.api.history('g');
    const copy = await p.a.api.copyAttachment('c', readable.id);
    expect(copy.ok && (copy.data as HeldAttachment).sealed).toMatchObject({ n: PDF.length });
    expect(p.a.plain.copyAttachment).not.toHaveBeenCalled();
    expect(p.a.plain.uploadSealed.mock.calls[0]!.slice(0, 2)).toEqual(['c', 'file']);
  });

  it('E2E-97: a picture goes with its small version', async () => {
    const p = await withGroup();
    const source = await sealedFile(p, new File([png(9, 9)], 'biển.png'));
    await p.a.api.copyAttachment('c', source.id);
    expect(p.a.plain.setPoster).toHaveBeenCalledTimes(2);
  });

  it('MED-1: between readable chats the server copies it, as before', async () => {
    const p = await withGroup();
    p.stored.push({ ...msg(1, 'mom', '', undefined, 'g'), attachments: [readable] });
    await p.a.api.history('g');
    await p.a.api.copyAttachment('g', readable.id);
    expect(p.a.plain.copyAttachment).toHaveBeenCalledWith('g', readable.id);
    expect(p.a.plain.uploadSealed).not.toHaveBeenCalled();
  });

  it('E2E-74: nothing is passed on of a file that does not check out', async () => {
    const p = await withGroup();
    const source = await sealedFile(p, new File([PDF], 'sổ.pdf'));
    p.held.get(source.id)![0]! ^= 1;
    expect(await p.a.api.copyAttachment('g', source.id)).toMatchObject({ ok: false });
    expect(p.a.plain.upload).not.toHaveBeenCalled();
  });
});
