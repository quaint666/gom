/**
 * The words of one encrypted message for its notification (E2E-62), for the service worker: it reads the message with the person's
 * session and opens it with the keys and pins this browser already holds. It writes nothing. Anything missing, unexpected or not
 * checked is null, and the notification then says only that there is a new message.
 */
import type { ChatMessage, Conversation, ServerChatKeys } from '../api.js';
import { toBase64 } from '../keys/crypto.js';
import type { ChatBoxes, KeyStore } from '../keys/store.js';
import { firstChars } from '../chars.js';
import { contentName, current, openSealed, pinName, seenName, signerOf, type Kept, type Seen } from './opening.js';
import { written } from './named.js';
import type { Pin } from './trust.js';

/**
 * What the push says of a message it may show: where it is, how many characters, and what to call a sticker. In a group also what
 * stands before the words, saying who wrote (`plain`), and when the message names this person or everyone, saying that (`lead`).
 */
export interface Asked { conversation: string; seq: number; message: string; chars: number; sticker: string; plain?: string; lead?: string; named?: 'you' | 'all' }

export function createNotice(ask: typeof fetch, store: KeyStore & ChatBoxes) {
  async function read<T>(address: string): Promise<T | null> {
    const response = await ask(address);
    return response.ok ? await response.json() as T : null;
  }

  // No steps are wanted, only the people.
  const keysOf = (chat: string) => read<ServerChatKeys>(`/api/keys/chats/${encodeURIComponent(chat)}?after=${0x7fffffff}`);

  /** Whose keys a chat's messages are sealed under: its own, or for a thread, which has none, its group's (THR-15). */
  async function keyed(chat: string): Promise<{ home: string; keys: ServerChatKeys } | null> {
    const own = await keysOf(chat);
    if (own !== null) return { home: chat, keys: own };
    const group = (await read<Conversation[]>('/api/conversations'))?.find((c) => c.threads?.includes(chat))?.id;
    const keys = group === undefined ? null : await keysOf(group);
    return keys === null ? null : { home: group!, keys };
  }

  async function words({ conversation, seq, message, chars, sticker, plain = '', lead, named }: Asked): Promise<string | null> {
    const me = await read<{ id: string; displayName: string }>('/api/me');
    if (me === null) return null;
    const mine = await store.load(me.id);
    if (mine === null || mine.aside === true || mine.pending !== undefined) return null;
    const chat = encodeURIComponent(conversation);
    const page = await read<{ messages: ChatMessage[] }>(`/api/conversations/${chat}/messages?before=${seq + 1}&limit=1`);
    const found = page?.messages.find((m) => m.id === message);
    if (found?.sealed === undefined || found.sealed === null || found.deleted) return null;
    const at = await keyed(conversation);
    if (at === null) return null;
    const { home, keys } = at;
    // Keys the server no longer matches are used for nothing (E2E-25).
    if (keys.people.find((p) => p.id === me.id)?.accountKey !== toBase64(mine.identity.accountPublic)) return null;
    const sender = keys.people.find((p) => p.id === found.sender.id);
    const box = store.chats(me.id);
    const kept = await box.get<Kept>(contentName(home, found.sealed.keyNumber));
    if (sender === undefined || kept === undefined) return null;
    const signer = signerOf(sender, found.sealed.device, await box.get<Pin>(pinName(sender.id)), null);
    if (signer === null || signer.unchecked) return null;
    const said = await openSealed(kept.key, signer, conversation, { sender: sender.id, clientId: found.clientId }, found.sealed);
    if (said === null || !current(said, found.sealed.revision ?? 0, await box.get<Seen>(seenName(conversation, { sender: sender.id, clientId: found.clientId })))) return null;
    if ('sticker' in said) return plain + sticker;
    // Named only if the words hold it: what travels beside them is not what was written (MSG-23).
    const held = named !== undefined && written(said.text, named === 'all' ? 'all' : me.displayName);
    const shown = firstChars(said.text, chars);
    // With no words to show, the line the server wrote (what kind of files came) stays.
    return shown === '' ? '' : (held ? lead ?? plain : plain) + shown;
  }

  return (asked: Asked): Promise<string | null> => words(asked).catch(() => null);
}
