/**
 * Encrypted chats as the page sees them (e2e.js, loaded only with encryption on): the same `Api` and live events, with what is
 * sealed opened on the way in and what goes into a one-to-one chat sealed on the way out, so that the rest of the page draws and
 * sends words as it always has (docs/encryption.md §7).
 */
import type { Api, Attachment, ChatEvent, ChatMessage, Conversation, Failure, HeldAttachment, Result } from '../api.js';
import type { LiveHandlers } from '../chat/live.js';
import type { Shown } from '../chat/model.js';
import type { SafetyKeeper } from '../chat/safety.js';
import { limits } from '../limits.js';
import type { ChatBoxes, KeyStore } from '../keys/store.js';
import { firstChars } from '../chars.js';
import type { FileRef } from './box.js';
import { searchOpened } from './search.js';
import { createSession, type Opened, type Session } from './session.js';

export { beginReplace, type Replacement } from './replace.js';

export interface Hooks {
  /** What stands where an encrypted message cannot be opened on this device. */
  unreadable: string;
  /** The other person's account key changed (E2E-45). */
  changed(conversation: string): void;
  /** The other person was given the keys of earlier messages (E2E-11, E2E-56). */
  given?(conversation: string): void;
  /** The person is without their keys for now: nothing is opened or sent. */
  locked?: boolean;
}
export interface Encrypted {
  api: Api; live(handlers: LiveHandlers): LiveHandlers;
  /** Absent while the person is without their keys. */
  safety?: SafetyKeeper;
}

export async function open(api: Api, store: KeyStore & ChatBoxes, hooks: Hooks): Promise<Encrypted> {
  const me = await api.me();
  let session: Session | null = null;
  if (me.ok && !hooks.locked) {
    const kept = await store.load(me.data.id);
    if (kept !== null && kept.aside !== true && kept.pending === undefined) {
      session = createSession({ api, identity: kept.identity, userId: me.data.id, box: store.chats(me.data.id), changed: (chat) => hooks.changed(chat), given: (chat) => hooks.given?.(chat) });
      void session.start();
    }
  }
  const safety: SafetyKeeper | undefined = session === null ? undefined : {
    read: (chat) => session.safety(chat), verify: (chat, number) => session.verify(chat, number), approve: (chat, number) => session.approve(chat, number),
  };
  return { ...wrap(api, session, hooks.unreadable, hooks.changed), ...(safety === undefined ? {} : { safety }) };
}

/** What a notification may show of it (E2E-62): a sticker's kind is the list's line; null: only that there is a new message. */
const noteWords = (said: Opened | null): string | null =>
  said === null || said.unchecked ? null : 'sticker' in said ? '' : firstChars(said.text, limits().quoteChars);
const refused = (error: 'chat_encrypted' | 'chat_blocked'): Failure => ({ ok: false, status: 409, error });
const map = <T, U>(result: Result<T>, to: (data: T) => Promise<U>): Promise<Result<U>> =>
  result.ok ? to(result.data).then((data) => ({ ok: true as const, data })) : Promise.resolve(result);

/**
 * What the server lists of a sealed message's files, filled in from what the message says of them: the server holds no name or
 * shape. One the message does not describe stays without them, and nothing opens it.
 */
const described = (listed: Attachment[], files: FileRef[] | null | undefined): HeldAttachment[] => listed.map((a) => {
  const file = files?.find((f) => f.id === a.id && f.kind === a.kind);
  return file === undefined ? a
    : { ...a, name: file.name, size: file.n, width: file.w ?? null, height: file.h ?? null, durationMs: file.ms ?? null, animated: file.anim === true, sealed: file };
});

export function wrap(api: Api, session: Session | null, unreadable: string, waits: (conversation: string) => void = () => undefined): Encrypted {
  /** Whether each conversation is one-to-one, as the list last said. */
  const direct = new Map<string, boolean>();
  /** The sealed messages shown, for reporting one. */
  const shown = new Map<string, ChatMessage>();

  async function isDirect(conversation: string): Promise<boolean> {
    if (!direct.has(conversation)) await conversations();
    return direct.get(conversation) === true;
  }

  const content = async (chat: string, sender: string, clientId: string, sealed: NonNullable<ChatMessage['sealed']>) =>
    session === null ? null : session.open(chat, { sender, clientId }, sealed);

  /** The message as it reads; one with nothing sealed in it is left alone. */
  async function message(m: ChatMessage): Promise<ChatMessage> {
    let out: Shown = m;
    if (m.sealed && !m.deleted) {
      shown.set(m.id, m);
      const said = await content(m.conversationId, m.sender.id, m.clientId, m.sealed);
      out = said !== null && 'sticker' in said ? { ...out, body: '', sticker: said.sticker } : { ...out, body: said?.text ?? unreadable };
      if (said?.unchecked) out = { ...out, unchecked: true };
      if (m.attachments) out = { ...out, attachments: described(m.attachments, said?.files) };
      out = { ...out, noteWords: noteWords(said) };
    }
    const reply = m.reply;
    if (reply?.sealed && reply.sender && reply.clientId) {
      const said = await content(m.conversationId, reply.sender.id, reply.clientId, reply.sealed);
      out = {
        ...out,
        reply: said !== null && 'sticker' in said ? { ...reply, snippet: '', sticker: said.sticker }
          : { ...reply, snippet: said === null ? unreadable : [...said.text].slice(0, limits().quoteChars).join('') },
      };
    }
    return out;
  }
  const messages = (all: ChatMessage[]) => Promise.all(all.map(message));

  async function conversations(): Promise<Result<Conversation[]>> {
    return map(await api.conversations(), (chats) => Promise.all(chats.map(async (c) => {
      direct.set(c.id, c.kind === 'direct');
      const last = c.lastMessage;
      if (!last?.sealed || !last.clientId) return c;
      const said = await content(c.id, last.sender.id, last.clientId, last.sealed);
      const read = said !== null && 'sticker' in said ? { ...last, sticker: said.sticker } : { ...last, body: said?.text ?? unreadable };
      return { ...c, lastMessage: { ...read, noteWords: noteWords(said) } };
    })));
  }

  async function sealed(conversation: string, clientId: string, said: { text: string } | { sticker: string }, replyTo?: string, files?: FileRef[]): Promise<Result<ChatMessage>> {
    if (session === null) return refused('chat_encrypted');
    const out = await session.seal(conversation, clientId, said, replyTo, files);
    // A verified person's key changed since the chat was opened: the page is told, to show what waits.
    if (!out.ok && 'why' in out && out.why === 'blocked') waits(conversation);
    if (!out.ok) return 'why' in out ? refused('chat_blocked') : out;
    return map(await api.sendSealed(conversation, clientId, out.sealed, replyTo, files?.map((f) => f.id)), message);
  }

  const wrapped: Api = {
    ...api,
    conversations,
    history: async (conversation, before, to) => map(await api.history(conversation, before, to), async (d) => {
      const opened = await messages(d.messages);
      // Opening the chat is a chance to hand the other person what they lack (E2E-56); the thread does not wait for it.
      if (d.messages.some((m) => m.sealed)) void session?.sync(conversation).catch(() => undefined);
      return { ...d, messages: opened };
    }),
    pins: async (conversation) => map(await api.pins(conversation), async (d) => ({ pins: await messages(d.pins) })),
    search: async (conversation, query, progress) => {
      if (!await isDirect(conversation)) return api.search(conversation, query);
      // Never to the server: the words stay here (E2E-8). One that does not open is found by nothing.
      return searchOpened({
        history: api.history,
        words: async (m) => {
          if (!m.sealed) return m.body;
          const said = await content(conversation, m.sender.id, m.clientId, m.sealed);
          return said !== null && 'text' in said ? said.text : null;
        },
      }, conversation, query, progress);
    },
    send: async (conversation, clientId, body, replyTo, attachments, mentions, noMentions) => {
      if (!await isDirect(conversation)) return api.send(conversation, clientId, body, replyTo, attachments, mentions, noMentions);
      return attachments && attachments.length > 0 ? refused('chat_encrypted') : sealed(conversation, clientId, { text: body }, replyTo);
    },
    // Files sealed for an encrypted chat go nowhere else: elsewhere nothing could open them.
    sendFiles: async (conversation, clientId, body, files, replyTo) =>
      await isDirect(conversation) ? sealed(conversation, clientId, { text: body }, replyTo, files) : refused('chat_encrypted'),
    sendSticker: async (conversation, clientId, sticker, replyTo) =>
      await isDirect(conversation) ? sealed(conversation, clientId, { sticker }, replyTo) : api.sendSticker(conversation, clientId, sticker, replyTo),
    report: async (what) => {
      const m = what.messageId === undefined ? undefined : shown.get(what.messageId);
      if (m === undefined || session === null) return api.report(what);
      const messageKey = await session.reportKey(m.conversationId, { sender: m.sender.id, clientId: m.clientId }, m.sealed!);
      return api.report(messageKey === null ? what : { ...what, messageKey });
    },
  };

  return {
    api: wrapped,
    live(handlers) {
      /** Opening takes a while: what changes a thread is handed on in the order it came. */
      let turn: Promise<unknown> = Promise.resolve();
      const then = (run: () => Promise<void> | void) => { turn = turn.then(run).catch(() => undefined); };
      return {
        ...handlers,
        event: (conversation, event) => then(async () => handlers.event(conversation, { ...event, message: await message(event.message) })),
        events: (conversation, events, hasMore) => then(async () => {
          const opened: ChatEvent[] = await Promise.all(events.map(async (e) => ({ ...e, message: await message(e.message) })));
          handlers.events(conversation, opened, hasMore);
        }),
        hidden: (conversation, id) => then(() => handlers.hidden(conversation, id)),
        cleared: (conversation, seq) => then(() => handlers.cleared(conversation, seq)),
      };
    },
  };
}
