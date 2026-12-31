/**
 * Encrypted chats as the page sees them (e2e.js, loaded only with encryption on): the same `Api` and live events, with what is
 * sealed opened on the way in and what goes into a one-to-one chat sealed on the way out, so that the rest of the page draws and
 * sends words as it always has (docs/encryption.md §7).
 */
import type { Api, Attachment, ChatEvent, ChatMessage, Conversation, ErrorCode, Failure, HeldAttachment, LastMessage, Mentioned, Result } from '../api.js';
import type { LiveHandlers } from '../chat/live.js';
import type { Shown } from '../chat/model.js';
import type { SafetyKeeper } from '../chat/safety.js';
import type { SealedChats } from '../chat/sealed.js';
import { createGroups, type Groups } from './groups.js';
import type { Words } from './groupviews.js';
import { limits } from '../limits.js';
import type { ChatBoxes, KeyStore } from '../keys/store.js';
import { firstChars } from '../chars.js';
import { sealBlob } from './blob.js';
import type { FileRef, SealedPart } from './box.js';
import { createFiles, type SealedFiles } from './files.js';
import { prepareMedia, type Media } from './media.js';
import { heldMentions, written } from './named.js';
import { pictureType } from './pictureinfo.js';
import { canvasDraw, preparePicture, type Draw, type Picture } from './pictures.js';
import { toBase64 } from '../keys/crypto.js';
import { createChanges } from './changes.js';
import { createPass } from './pass.js';
import { searchOpened } from './search.js';
import { createSession, type Opened, type Session } from './session.js';

export { beginReplace, type Replacement } from './replace.js';

export interface Hooks {
  /** What stands where an encrypted message cannot be opened on this device. */
  unreadable: string;
  /** The other person's account key changed (E2E-45). */
  changed(conversation: string): void;
  /** The other person was given the keys of earlier messages (E2E-11, E2E-56); `name`: in a group, who was. */
  given?(conversation: string, name?: string): void;
  /** The person is without their keys for now: nothing is opened or sent. */
  locked?: boolean;
  /** The page's words that a group's keys show too. */
  words: Words;
}
export interface Encrypted {
  api: Api; live(handlers: LiveHandlers): LiveHandlers;
  /** The opened pictures, for the page to show. */
  files: SealedFiles;
  /** Absent while the person is without their keys. */
  safety?: SafetyKeeper;
  /** The same: a group's keys, as the page shows them. */
  groups?: SealedChats;
}

export async function open(api: Api, store: KeyStore & ChatBoxes, hooks: Hooks): Promise<Encrypted> {
  const me = await api.me(true);
  let session: Session | null = null;
  let groups: Groups | undefined;
  if (me.ok && !hooks.locked) {
    const kept = await store.load(me.data.id);
    if (kept !== null && kept.aside !== true && kept.pending === undefined) {
      const box = store.chats(me.data.id);
      groups = createGroups({ api, box, userId: me.data.id, deviceId: kept.identity.deviceId, words: hooks.words });
      session = createSession({ api, identity: kept.identity, userId: me.data.id, box, groups: groups.port, changed: (chat) => hooks.changed(chat), given: async (chat, person) => hooks.given?.(chat, await groups?.nameOf(chat, person)) });
      groups.use(session);
      void session.start();
    }
  }
  const safety: SafetyKeeper | undefined = session === null ? undefined : {
    read: (chat) => session.safety(chat), verify: (chat, number) => session.verify(chat, number), approve: (chat, number) => session.approve(chat, number),
  };
  return { ...wrap(api, session, hooks.unreadable, hooks.changed, canvasDraw, groups), ...(safety === undefined ? {} : { safety }) };
}

/** What a notification may show of it (E2E-62): a sticker's kind is the list's line; null: only that there is a new message. */
const noteWords = (said: Opened | null): string | null =>
  said === null || said.unchecked ? null : 'sticker' in said ? '' : firstChars(said.text, limits().quoteChars);
const refused = (error: ErrorCode): Failure => ({ ok: false, status: 409, error });
const map = <T, U>(result: Result<T>, to: (data: T) => Promise<U>): Promise<Result<U>> =>
  result.ok ? to(result.data).then((data) => ({ ok: true as const, data })) : Promise.resolve(result);

/**
 * What the server lists of a sealed message's files, filled in from what the message says of them: the server holds no name or
 * shape. One the message does not describe is marked as one nothing opens (E2E-98).
 */
const described = (listed: Attachment[], files: FileRef[] | null | undefined): HeldAttachment[] => listed.map((a) => {
  const file = files?.find((f) => f.id === a.id && f.kind === a.kind);
  return file === undefined ? { ...a, sealed: null }
    : { ...a, name: file.name, size: file.n, width: file.w ?? null, height: file.h ?? null, durationMs: file.ms ?? null, animated: file.anim === true, sealed: file };
});

export function wrap(api: Api, session: Session | null, unreadable: string, waits: (conversation: string) => void = () => undefined, draw: Draw = canvasDraw,
  groups?: Groups): Encrypted {
  const files = createFiles({ fetch: (id, small) => api.sealedBytes(id, small) });
  /** The conversations a list has called one-to-one, ever, and all it has listed: a chat never changes kind, so a later list that
   * says otherwise is not believed. */
  const direct = new Set<string>(), listedChats = new Set<string>();
  /** The sealed messages shown, for reporting one. */
  const shown = new Map<string, ChatMessage>();

  /** Whether it is one-to-one. A failure where nothing says what kind of chat it is: then nothing goes there. */
  /** A thread's group, as the group's list of threads gave it; anything else is its own. What kind of chat a thread is, and whose
   * keys it uses, are its group's. */
  const homes = new Map<string, string>();
  const home = (conversation: string) => homes.get(conversation) ?? conversation;
  async function isDirect(of: string): Promise<boolean | Failure> {
    const conversation = home(of);
    if (direct.has(conversation)) return true;
    const asked = listedChats.has(conversation) ? null : await conversations();
    if (direct.has(conversation)) return true;
    if (listedChats.has(conversation)) return false;
    return asked !== null && !asked.ok ? asked : refused('chat_blocked');
  }
  const sealedHere = async (conversation: string) => session !== null && await session.sealedHere(conversation);
  /**
   * What is written here is sealed: a one-to-one chat; with this device's keys, a group, whose first send makes its keys; and any
   * chat this device has sealed or opened a message in, whatever the server now calls it.
   */
  async function isSealed(of: string): Promise<boolean | Failure> {
    const conversation = home(of);
    if (direct.has(conversation) || await sealedHere(conversation)) return true;
    const one = await isDirect(conversation);
    if (one === true || (groups !== undefined && await groups.port.is(conversation))) return true;
    return one;
  }

  let mine: Promise<{ id: string; displayName: string } | null> | undefined;
  /** Who this is, to check that a mention of them is in the words; asked once, and again after no answer. */
  const myName = () => mine ??= api.me().then((r) => { if (r.ok) return r.data; mine = undefined; return null; });

  const content = async (chat: string, sender: string, clientId: string, sealed: NonNullable<ChatMessage['sealed']>) =>
    session === null ? null : session.open(chat, { sender, clientId }, sealed);

  /** The message as it reads; one with nothing sealed in it is left alone. */
  async function message(m: ChatMessage): Promise<ChatMessage> {
    let out: Shown = await changes.reactions(m);
    if (m.sealed && !m.deleted) {
      shown.set(m.id, m);
      const said = await content(m.conversationId, m.sender.id, m.clientId, m.sealed);
      out = said !== null && 'sticker' in said ? { ...out, body: '', sticker: said.sticker } : { ...out, body: said?.text ?? unreadable };
      if (said?.unchecked) out = { ...out, unchecked: true };
      if (m.attachments) out = { ...out, attachments: described(m.attachments, said?.files) };
      out = { ...out, noteWords: noteWords(said) };
      if (out.mentionsAll || out.mentions?.length) out = heldMentions(out, said !== null && 'text' in said ? said.text : null, await myName());
    }
    pass.saw(out.attachments);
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

  /** A row of a list, its sealed last message opened on this device. */
  async function preview<T extends { lastMessage: LastMessage | null }>(row: T, conversation: string): Promise<T> {
    const last = row.lastMessage;
    if (!last?.sealed || !last.clientId) return row;
    const said = await content(conversation, last.sender.id, last.clientId, last.sealed);
    const read = said !== null && 'sticker' in said ? { ...last, sticker: said.sticker } : { ...last, body: said?.text ?? unreadable };
    return { ...row, lastMessage: { ...read, noteWords: noteWords(said) } };
  }

  async function conversations(): Promise<Result<Conversation[]>> {
    const listed = await api.conversations();
    if (listed.ok) await groups?.listed(listed.data).catch(() => undefined);
    return map(listed, (chats) => Promise.all(chats.map(async (c) => {
      listedChats.add(c.id);
      for (const t of c.threads ?? []) { homes.set(t, c.id); session?.adopt(t, c.id); }
      if (c.kind === 'direct') direct.add(c.id);
      return preview(c, c.id);
    })));
  }

  /** A picture, a video or a file, as what is sealed of it; a picture is known by its first bytes, whatever its name. */
  async function ready(file: File, poster: Blob | null): Promise<(Media | Picture & { kind: 'image' }) | ErrorCode> {
    if (pictureType(new Uint8Array(await file.slice(0, 16).arrayBuffer())) === null) return prepareMedia(file, poster, limits(), draw);
    const picture = await preparePicture(file, limits(), draw);
    return typeof picture === 'string' ? picture : { ...picture, kind: 'image' };
  }

  /**
   * A file for an encrypted chat: made ready and sealed on this device, sent up as bytes nothing else reads, its small version
   * after it (E2E-73). What comes back holds what opens it, to go inside the message.
   */
  async function sendFile(conversation: string, file: File, onProgress: (fraction: number) => void, poster: Blob | null): Promise<Result<HeldAttachment>> {
    const made = await ready(file, poster);
    if (typeof made === 'string') return refused(made);
    const main = await sealBlob(made.main);
    const small = made.small === undefined ? undefined : await sealBlob(made.small);
    const up = await api.uploadSealed(conversation, made.kind, new Blob([main.sealed]), onProgress);
    if (!up.ok) return up;
    if (small !== undefined) {
      const sent = await api.setPoster(up.data.id, new Blob([small.sealed]));
      if (!sent.ok) return sent;
    }
    const part = (blob: typeof main, n: number): SealedPart => ({ k: toBase64(blob.key), sha: toBase64(blob.sha), n });
    const ref: FileRef = {
      id: up.data.id, kind: made.kind, name: made.name, ...part(main, made.main.length),
      ...(made.width === undefined ? {} : { w: made.width }), ...(made.height === undefined ? {} : { h: made.height }),
      ...('durationMs' in made && made.durationMs !== undefined ? { ms: made.durationMs } : {}), ...('anim' in made && made.anim ? { anim: true } : {}),
      ...(small === undefined ? {} : { t: part(small, made.small!.length) }),
    };
    files.seed(ref.id, false, made.main, made.kind);
    if (made.small !== undefined) files.seed(ref.id, true, made.small);
    return { ok: true, data: { ...described([up.data], [ref])[0]! } };
  }

  /** Who is named goes beside the sealed words (MSG-23). */
  const beside = (words: string, mentions?: string[]): Mentioned =>
    ({ ...(mentions?.length ? { mentions } : {}), ...(written(words, 'all') ? { mentionsAll: true } : {}) });

  async function sealed(conversation: string, clientId: string, said: { text: string } | { sticker: string }, replyTo?: string, files?: FileRef[],
    mentioned: Mentioned = {}): Promise<Result<ChatMessage>> {
    if (session === null) return refused('chat_encrypted');
    const out = await session.seal(conversation, clientId, said, replyTo, files);
    // A verified person's key changed since the chat was opened: the page is told, to show what waits.
    if (!out.ok && 'why' in out && out.why === 'blocked') waits(conversation);
    if (!out.ok) return 'why' in out ? refused('chat_blocked') : out;
    return map(await api.sendSealed(conversation, clientId, out.sealed, replyTo, files?.map((f) => f.id), mentioned), message);
  }

  const hasKeys = async (conversation: string) => groups !== undefined && await groups.port.is(home(conversation)) && await groups.hasKeys(home(conversation));
  const changes = createChanges({ api, session, isDirect, hasKeys, content, shown: (id) => shown.get(id), waits });
  const pass = createPass({ api, isSealed, upload: (to, file, poster) => wrapped.upload(to, file, () => undefined, poster) });

  const wrapped: Api = {
    ...api,
    threads: async (group) => {
      const listed = await api.threads(group);
      if (listed.ok) for (const t of listed.data.threads) { homes.set(t.id, group); session?.adopt(t.id, group); }
      return map(listed, async (l) => ({ threads: await Promise.all(l.threads.map((t) => preview(t, t.id))) }));
    },
    edit: changes.edit,
    react: changes.react,
    copyAttachment: pass.copy,
    conversations,
    upload: async (conversation, file, onProgress, poster) => {
      const seals = await isSealed(conversation);
      if (typeof seals !== 'boolean') return seals;
      if (!seals) return api.upload(conversation, file, onProgress);
      if (session === null) return refused('chat_encrypted');
      // The server takes a sealed file only where there are keys: a group's are made now, if this is the first thing said.
      const one = await isDirect(conversation);
      if (typeof one !== 'boolean') return one;
      if (!one) {
        const now = await session.sync(home(conversation)).catch(() => null);
        if (now?.state !== 'ready') return refused('chat_blocked');
      }
      return sendFile(conversation, file as File, onProgress, poster ?? null);
    },
    media: async (conversation, kind, before, to) => map(await api.media(conversation, kind, before, to), async (d) => {
      const opened = new Map((await Promise.all((d.messages ?? []).map(async (m) => {
        const from = d.items.find((i) => i.messageId === m.id);
        return from === undefined ? undefined : [m.id, await content(conversation, from.sender.id, m.clientId, m.sealed)] as const;
      }))).filter((x) => x !== undefined));
      return { ...d, items: d.items.map((i) => {
        if (!opened.has(i.messageId)) { pass.saw([i.attachment]); return i; }
        const said = opened.get(i.messageId) ?? null;
        const attachment = described([i.attachment], said?.files)[0]!;
        pass.saw([attachment]);
        return { ...i, body: said !== null && 'text' in said ? said.text : unreadable, attachment };
      }) };
    }),
    history: async (conversation, before, to) => map(await api.history(conversation, before, to), async (d) => {
      const opened = await messages(d.messages);
      // Opening the chat is a chance to hand the other person what they lack (E2E-56); the thread does not wait for it.
      if (d.messages.some((m) => m.sealed)) void session?.sync(conversation).catch(() => undefined);
      return { ...d, messages: opened };
    }),
    pins: async (conversation) => map(await api.pins(conversation), async (d) => ({ pins: await messages(d.pins) })),
    search: async (conversation, query, progress) => {
      if (!await sealedHere(conversation)) {
        const one = await isDirect(conversation);
        if (groups?.chats.isSealed(home(conversation)) !== true) {
          if (typeof one !== 'boolean') return one;
          if (!one) return api.search(conversation, query);
        }
      }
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
      const seals = await isSealed(conversation);
      if (typeof seals !== 'boolean') return seals;
      if (!seals) return api.send(conversation, clientId, body, replyTo, attachments, mentions, noMentions);
      return attachments && attachments.length > 0 ? refused('chat_encrypted')
        : sealed(conversation, clientId, { text: body }, replyTo, undefined, noMentions ? {} : beside(body, mentions));
    },
    // Files sealed for an encrypted chat go nowhere else: elsewhere nothing could open them.
    sendFiles: async (conversation, clientId, body, files, replyTo, mentions) => {
      const seals = await isSealed(conversation);
      if (typeof seals !== 'boolean') return seals;
      return seals ? sealed(conversation, clientId, { text: body }, replyTo, files, beside(body, mentions)) : refused('chat_encrypted');
    },
    sendSticker: async (conversation, clientId, sticker, replyTo) => {
      const seals = await isSealed(conversation);
      if (typeof seals !== 'boolean') return seals;
      return seals ? sealed(conversation, clientId, { sticker }, replyTo) : api.sendSticker(conversation, clientId, sticker, replyTo);
    },
    addMember: (conversation, gomId) => groups === undefined ? api.addMember(conversation, gomId) : groups.acting(conversation, () => api.addMember(conversation, gomId)),
    approveRequest: (conversation, request) => groups === undefined ? api.approveRequest(conversation, request) : groups.acting(conversation, () => api.approveRequest(conversation, request)),
    report: async (what) => {
      const m = what.messageId === undefined ? undefined : shown.get(what.messageId);
      if (m === undefined || session === null) return api.report(what);
      const messageKey = await session.reportKey(m.conversationId, { sender: m.sender.id, clientId: m.clientId }, m.sealed!);
      return api.report(messageKey === null ? what : { ...what, messageKey });
    },
  };

  return {
    api: wrapped,
    files,
    ...(groups === undefined ? {} : { groups: groups.chats }),
    live(handlers) {
      /** Opening takes a while: what changes a thread is handed on in the order it came. */
      let turn: Promise<unknown> = Promise.resolve();
      const then = (run: () => Promise<void> | void) => { turn = turn.then(run).catch(() => undefined); };
      return {
        ...handlers,
        state: (connected) => { handlers.state(connected); if (connected) groups?.again(); },
        conversations: () => { handlers.conversations(); groups?.again(); },
        keys: (conversation) => groups?.again(conversation),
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
