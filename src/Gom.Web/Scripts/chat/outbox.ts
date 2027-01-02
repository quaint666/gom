import type { Attachment, ChatEvent, Failure, HeldAttachment, User } from '../api.js';
import type { ChatDeps, OutboxItem } from '../pages/chat.js';
import type { Page } from './page.js';
import type { Shown } from './model.js';
import { addPending, setPending, type Thread } from './store.js';

/** A busy or failing server is tried this many times before the message is called failed. A bad network, or a server that is away, is waited out for ever. */
const MAX_SERVER_TRIES = 5;
const MAX_RETRY_WAIT_MS = 30_000;
/** A proxy or tunnel answering for a server that is away (as `sw.js` takes them): waited out like a bad network. */
const AWAY = [502, 503, 504, 530];

/** What sending needs from the page around it. */
export interface OutboxContext {
  me(): User | null;
  threads: Map<string, Thread>;
  thread(conversation: string): Thread;
  /** Whether you are still in this conversation. */
  has(conversation: string): boolean;
  apply(conversation: string, event: ChatEvent): void;
  signIn(): void;
}

/** Messages on their way: one at a time for each conversation, kept across a reload, tried again until sent or refused. */
export function createOutbox(page: Page, chat: OutboxContext) {
  const { api, deps } = page;
  let store: ReturnType<ChatDeps['outbox']> | null = null;

  /** A message as it is written down, so that a reload or a discarded tab does not lose what has not gone yet. */
  const itemOf = (conversation: string, p: Shown): OutboxItem => ({ ...(p.state === 'failed' && p.error ? { failed: p.error } : {}), conversation, clientId: p.clientId!, body: p.body, createdAt: p.createdAt, ...(p.reply ? { replyTo: p.reply } : {}), ...(p.attachments && p.attachments.length > 0 ? { attachments: p.attachments } : {}), ...(p.sticker ? { sticker: p.sticker } : {}), ...(p.mentions && p.mentions.length > 0 ? { mentions: p.mentions } : {}), ...(p.noMentions ? { noMentions: true } : {}) });

  const pending = (id: string, clientId: string): Shown | undefined => chat.thread(id).pending.find((x) => x.clientId === clientId);

  /** Writes down a new message. */
  function hold(id: string, clientId: string): void {
    const p = pending(id, clientId);
    if (p !== undefined) store?.add(itemOf(id, p));
  }

  /** Writes down how one now stands. One that has gone, here or in another tab, is not brought back. */
  function note(id: string, clientId: string): void {
    const p = pending(id, clientId);
    if (p !== undefined) store?.update(itemOf(id, p));
  }

  /** The server has this one. */
  const done = (clientId: string): void => store?.remove(clientId);

  /** Puts a message of yours in the conversation, as the answer if one is being written, and sends it. */
  async function post(id: string, what: { body: string; attachments?: Attachment[]; sticker?: string; mentions?: string[] }): Promise<void> {
    const t = chat.thread(id);
    const reply = t.replying;
    t.replying = null;
    const clientId = deps.newId();
    // If an earlier message is still waiting, this one waits behind it: they must reach the server in the order written.
    const waiting = t.pending.some((x) => x.state === 'queued');
    addPending(t, {
      id: clientId, clientId, seq: 0, conversationId: id, sender: { id: chat.me()!.id, displayName: chat.me()!.displayName }, ...what,
      createdAt: deps.now().toISOString(), state: waiting ? 'queued' : 'sending', ...(reply ? { reply } : {}),
    });
    t.stick = true;
    hold(id, clientId);
    if (!waiting) await flush(id);
  }

  /** Sends the waiting messages of one conversation, one at a time, until they are gone, or the network or server says wait. */
  async function flush(id: string): Promise<void> {
    const t = chat.thread(id);
    if (t.flushing) return;
    t.flushing = true;
    try {
      for (;;) {
        const p = t.pending.find((x) => x.state !== 'failed');
        if (p === undefined) return;
        setPending(t, p.clientId, 'sending');
        const files = p.attachments?.map((a) => a.id) ?? [];
        // Files of an encrypted chat carry their keys, which go sealed inside the message and never as they are.
        const sealed = (p.attachments as HeldAttachment[] | undefined)?.flatMap((a) => (a.sealed ? [a.sealed] : [])) ?? [];
        const result = sealed.length > 0 ? await api.sendFiles(id, p.clientId, p.body, sealed, p.reply?.id, p.mentions ?? undefined)
          : p.sticker ? await api.sendSticker(id, p.clientId, p.sticker, p.reply?.id)
          : p.noMentions ? await api.send(id, p.clientId, p.body, p.reply?.id, files.length > 0 ? files : undefined, undefined, true)
          : p.mentions && p.mentions.length > 0 ? await api.send(id, p.clientId, p.body, p.reply?.id, files.length > 0 ? files : undefined, p.mentions)
          : files.length > 0 ? await api.send(id, p.clientId, p.body, p.reply?.id, files) : await api.send(id, p.clientId, p.body, p.reply?.id);
        if (result.ok) {
          t.failures = 0;
          t.attempts.delete(p.clientId);
          chat.apply(id, { seq: result.data.seq, kind: 'created', message: result.data });
          done(p.clientId!);
          continue;
        }
        if (result.error === 'unauthorized') { setPending(t, p.clientId, 'queued'); chat.signIn(); return; }
        // The server wants a newer page: it waits, kept in the outbox, and goes once the page has reloaded.
        if (result.error === 'update_required' || result.error === 'app_update_required') { setPending(t, p.clientId, 'queued', result); note(id, p.clientId); return; }

        // "keys_stale": another step of the chat's keys came first; it is sealed again under the newest.
        const transient = result.error === 'network' || result.error === 'server' || result.error === 'too_many_messages' || result.error === 'keys_stale';
        const tries = (t.attempts.get(p.clientId) ?? 0) + (result.error === 'network' || AWAY.includes(result.status) ? 0 : 1);
        t.attempts.set(p.clientId, tries);
        if (transient && tries < MAX_SERVER_TRIES) {
          setPending(t, p.clientId, 'queued', result);
          note(id, p.clientId);
          scheduleRetry(id, result);
          return;
        }
        // Turned away for good: it stays, with the reason, and the ones behind it go on.
        setPending(t, p.clientId, 'failed', result);
        t.attempts.delete(p.clientId);
        note(id, p.clientId);
      }
    } finally {
      t.flushing = false;
    }
  }

  function scheduleRetry(id: string, failure: Failure): void {
    const t = chat.thread(id);
    if (t.retryTimer !== null) deps.timer.clear(t.retryTimer);
    const wait = failure.error === 'too_many_messages' && failure.retryAfter !== undefined
      ? Math.max(1, failure.retryAfter) * 1000
      : Math.min(MAX_RETRY_WAIT_MS, 1000 * 2 ** t.failures);
    t.failures++;
    t.retryTimer = deps.timer.set(() => { t.retryTimer = null; void flush(id); }, wait);
  }

  /** The connection is back (or the page is shown again): try everything that is waiting now rather than at the next tick of the timer. */
  function retryAll(): void {
    for (const [id, t] of chat.threads) {
      if (!t.pending.some((p) => p.state === 'queued')) continue;
      if (t.retryTimer !== null) { deps.timer.clear(t.retryTimer); t.retryTimer = null; }
      void flush(id);
    }
  }

  function retry(id: string, clientId: string): void {
    const t = chat.thread(id);
    if (!t.pending.some((x) => x.clientId === clientId)) return;
    setPending(t, clientId, 'queued');
    note(id, clientId);
    void flush(id);
  }

  function discard(id: string, clientId: string): void {
    const t = chat.thread(id);
    t.pending = t.pending.filter((x) => x.clientId !== clientId);
    done(clientId);
  }

  /** Puts back what was left in the outbox when the page last closed, and sends it. The same ids make a second send harmless. */
  function restoreOutbox(): void {
    const me = chat.me();
    if (store === null || me === null) return;
    for (const item of store.load()) {
      if (!chat.has(item.conversation)) { store.remove(item.clientId); continue; }   // no longer in that conversation: let it go
      addPending(chat.thread(item.conversation), {
        id: item.clientId, clientId: item.clientId, seq: 0, conversationId: item.conversation,
        sender: { id: me.id, displayName: me.displayName }, body: item.body, createdAt: item.createdAt, ...(item.failed ? { state: 'failed' as const, error: item.failed } : { state: 'queued' as const }), ...(item.replyTo ? { reply: item.replyTo } : {}), ...(item.attachments && item.attachments.length > 0 ? { attachments: item.attachments } : {}), ...(item.sticker ? { sticker: item.sticker } : {}), ...(item.mentions && item.mentions.length > 0 ? { mentions: item.mentions } : {}), ...(item.noMentions ? { noMentions: true } : {}),
      });
    }
    for (const [id, t] of chat.threads) if (t.pending.length > 0) void flush(id);
  }

  return {
    /** Opens this person's kept messages; `restore` then puts them back and sends them. */
    use(gomId: string): void { store = deps.outbox(gomId); },
    restore: restoreOutbox,
    hold,
    done,
    post,
    flush,
    retryAll,
    retry,
    discard,
  };
}
