import type { Conversation } from '../api.js';
import type { Page } from './page.js';
import type { Thread } from './store.js';

/** What the receipts need from the page around them. */
export interface ReceiptsContext {
  /** A thread this page holds, if it does. */
  held(conversation: string): Thread | undefined;
  thread(conversation: string): Thread;
}

/** What has reached whom and who has read: asked for, kept as news arrives, and this device saying what it has. */
export function createReceipts(page: Page, chat: ReceiptsContext) {
  const { api, update } = page;
  /** What this device has and has not said yet, per conversation: a burst of messages is said once. */
  const owed = new Map<string, number>();

  async function fetch(conversation: string): Promise<void> {
    const result = await api.reads(conversation);
    if (!result.ok) return;   // only a nicety: without it your messages keep their one check
    const t = chat.thread(conversation);
    t.reads = { enabled: result.data.enabled, seqs: new Map(result.data.reads.map((r) => [r.userId, r.seq])) };
    t.delivered = new Map((result.data.delivered ?? []).map((d) => [d.userId, d.seq]));
    update();
  }

  function read(conversation: string, userId: string, seq: number): void {
    const t = chat.held(conversation);
    if (t === undefined || !t.reads.enabled || seq <= (t.reads.seqs.get(userId) ?? -1)) return;
    t.reads = { ...t.reads, seqs: new Map(t.reads.seqs).set(userId, seq) };
    update();
  }

  function delivered(conversation: string, userId: string, seq: number): void {
    const t = chat.held(conversation);
    if (t === undefined || seq <= (t.delivered.get(userId) ?? -1)) return;
    t.delivered = new Map(t.delivered).set(userId, seq);
    update();
  }

  /** This device has the conversation up to `seq`. Said after the current turn, once, with the highest number. */
  function have(conversation: string, seq: number): void {
    if (owed.size === 0) queueMicrotask(() => {
      for (const [id, upTo] of owed) void api.markDelivered(id, upTo);   // lost, it is said again when the list is next read
      owed.clear();
    });
    owed.set(conversation, Math.max(seq, owed.get(conversation) ?? 0));
  }

  /** The list just read: whatever it shows that this device had not said it has. */
  function listed(chats: Conversation[]): void {
    for (const c of chats) if (c.deliveredSeq !== undefined && c.lastSeq > c.deliveredSeq) have(c.id, c.lastSeq);
  }

  return { fetch, read, delivered, have, listed };
}
