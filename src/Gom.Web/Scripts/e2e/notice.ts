/**
 * The words of one encrypted message for its notification (E2E-62), for the service worker: it reads the message with the person's
 * session and opens it with the keys and pins this browser already holds. It writes nothing. Anything missing, unexpected or not
 * checked is null, and the notification then says only that there is a new message.
 */
import type { ChatMessage, ServerChatKeys } from '../api.js';
import { toBase64 } from '../keys/crypto.js';
import type { ChatBoxes, KeyStore } from '../keys/store.js';
import { firstChars } from '../chars.js';
import { contentName, current, openSealed, pinName, seenName, signerOf, type Kept, type Seen } from './opening.js';
import type { Pin } from './trust.js';

/** What the push says of a message it may show: where it is, how many characters, and what to call a sticker. */
export interface Asked { conversation: string; seq: number; message: string; chars: number; sticker: string }

export function createNotice(ask: typeof fetch, store: KeyStore & ChatBoxes) {
  async function read<T>(address: string): Promise<T | null> {
    const response = await ask(address);
    return response.ok ? await response.json() as T : null;
  }

  async function words({ conversation, seq, message, chars, sticker }: Asked): Promise<string | null> {
    const me = await read<{ id: string }>('/api/me');
    if (me === null) return null;
    const mine = await store.load(me.id);
    if (mine === null || mine.aside === true || mine.pending !== undefined) return null;
    const chat = encodeURIComponent(conversation);
    const page = await read<{ messages: ChatMessage[] }>(`/api/conversations/${chat}/messages?before=${seq + 1}&limit=1`);
    const found = page?.messages.find((m) => m.id === message);
    if (found?.sealed === undefined || found.sealed === null || found.deleted) return null;
    // No steps are wanted, only the people.
    const keys = await read<ServerChatKeys>(`/api/keys/chats/${chat}?after=${0x7fffffff}`);
    // Keys the server no longer matches are used for nothing (E2E-25).
    if (keys?.people.find((p) => p.id === me.id)?.accountKey !== toBase64(mine.identity.accountPublic)) return null;
    const sender = keys.people.find((p) => p.id === found.sender.id);
    const box = store.chats(me.id);
    const kept = await box.get<Kept>(contentName(conversation, found.sealed.keyNumber));
    if (sender === undefined || kept === undefined) return null;
    const signer = signerOf(sender, found.sealed.device, await box.get<Pin>(pinName(sender.id)), null);
    if (signer === null || signer.unchecked) return null;
    const said = await openSealed(kept.key, signer, conversation, { sender: sender.id, clientId: found.clientId }, found.sealed);
    if (said === null || !current(said, found.sealed.revision ?? 0, await box.get<Seen>(seenName(conversation, { sender: sender.id, clientId: found.clientId })))) return null;
    return 'sticker' in said ? sticker : firstChars(said.text, chars);
  }

  return (asked: Asked): Promise<string | null> => words(asked).catch(() => null);
}
