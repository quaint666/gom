/** Alice's and Bob's pages of one encrypted chat, over one pretend server, for the tests of what the page does with it. */
import { vi } from 'vitest';
import type { Api, Attachment, ChatMessage, Conversation, LastMessage, ReportRequest, Sealed } from '../Scripts/api.js';
import { wrap } from '../Scripts/e2e/page.js';
import { chat, msg } from './chat-harness.js';
import { owner, Server, session } from './e2e-harness.js';
import { ok } from './helpers.js';
import { webp } from './picture-fixtures.js';

export const UNREADABLE = 'không mở được';

/** Alice's and Bob's pages over one server, which keeps the messages of one chat as it is sent them. */
export function pages({ group = false } = {}) {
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
    return [...(group ? [chat('g', 'Thông báo', { kind: 'announce' })] : []), chat('c', 'Kia', last === undefined ? {} : { lastMessage: { seq: last.seq, body: '', createdAt: last.createdAt, sender: last.sender, clientId: last.clientId, sealed: last.sealed! } })];
  };
  const page = (id: string, device: ReturnType<typeof session>) => {
    const plain = {
      conversations: vi.fn(async () => ok(list())),
      history: vi.fn(async () => ok({ messages: structuredClone(stored), hasMore: false, lastSeq: stored.length })),
      send: vi.fn(),
      edit: vi.fn(async (_c: string, message: string, said: string | Omit<Sealed, 'device'>) => {
        const m = stored.find((x) => x.id === message)!;
        if (typeof said !== 'string') m.sealed = { ...said, device: device.id, replyTo: m.sealed!.replyTo ?? null };
        return ok(undefined);
      }),
      react: vi.fn(async (_c: string, message: string, emoji: string | { keyNumber: number; sealed: string; signature: string }) => {
        const m = stored.find((x) => x.id === message)!;
        if (typeof emoji !== 'string') m.sealedReactions = [...(m.sealedReactions ?? []).filter((r) => r.user.id !== id), { user: { id, displayName: id }, device: device.id, ...emoji }];
        return ok(undefined);
      }),
      /** The threads of 'c', which stands for a group here. */
      threads: vi.fn(async (_group: string) => ok({ threads: [{ id: 't', name: 'Cơm', rootMessageId: null, startedBy: id, lastSeq: 0, lastReadSeq: 0, replies: 0, unread: 0, followed: false, closed: false, lastMessageAt: null, lastMessage: null as LastMessage | null }] })),
      copyAttachment: vi.fn(async (_c: string, from: string) => ok({ id: `copy-${from}`, kind: 'file' as const, name: 'a', size: 1, width: null, height: null })),
      sendSealed: vi.fn(async (_c: string, clientId: string, sent: Omit<Sealed, 'device'>, replyTo?: string, attachments?: string[]) => {
        const message: ChatMessage = { ...msg(stored.length + 1, 'mom', '', undefined, _c), clientId, sender: { id, displayName: id }, sealed: { ...sent, device: device.id, replyTo: replyTo ?? null } };
        // As the server lists a sealed upload: its kind and the bytes it holds, no name and no shape.
        if (attachments) message.attachments = attachments.map((a) => ({ id: a, kind: kinds.get(a) ?? 'image', name: '', size: 32, width: null, height: null }));
        stored.push(message);
        return ok(structuredClone(message));
      }),
      report: vi.fn(async (what: ReportRequest) => { reported.push(what); return ok(undefined); }),
      ...uploads,
    };
    return { plain, session: device, ...wrap(plain as unknown as Api, device, UNREADABLE, undefined, draw) };
  };
  const [a, b] = [session(server, alice), session(server, bob)];
  /** Bob sets up only now, with a device that publishes what it needs. */
  const comeLate = async () => { await session(server, owner(server, 'bob')).start(); };
  /** Another client of Alice's account seals what this page never would. */
  const other = session(server, alice);
  const sealAs = async (clientId: string, content: { text: string } | { sticker: string }, revision: number): Promise<Sealed> => {
    const out = await other.seal('c', clientId, content, undefined, undefined, revision);
    if (!('sealed' in out)) throw new Error('not sealed');
    return { ...out.sealed, device: other.id, replyTo: null, revision };
  };
  return { sealAs, server, stored, held, kinds, reported, a: page('alice', a), b: page('bob', b), start: () => b.start(), comeLate };
}
