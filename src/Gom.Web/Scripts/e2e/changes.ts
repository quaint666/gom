/** What is changed on a message of an encrypted chat after it was sent: its words (E2E-41) and the reactions to it (E2E-78). */
import type { Api, ChatMessage, ErrorCode, Failure, Reaction } from '../api.js';
import { written } from './named.js';
import type { Read, Session } from './session.js';

export interface ChangesDeps {
  api: Api;
  /** Null while the person is without their keys. */
  session: Session | null;
  /** A failure where nothing says what kind of chat it is. */
  isDirect(conversation: string): Promise<boolean | Failure>;
  /** A group that has keys, asked of the server where this device has not seen any; false without this device's keys. */
  hasKeys(conversation: string): Promise<boolean>;
  content(conversation: string, sender: string, clientId: string, sealed: NonNullable<ChatMessage['sealed']>): Promise<Read | null>;
  /** The sealed message as the server last gave it. */
  shown(messageId: string): ChatMessage | undefined;
  /** A verified person's changed key waits (E2E-45). */
  waits(conversation: string): void;
}

const refused = (error: ErrorCode): Failure => ({ ok: false, status: 409, error });

export function createChanges(deps: ChangesDeps) {
  const { api, session } = deps;
  /** Why nothing was sealed; a Failure is passed on as it is. */
  const unsealed = (conversation: string, out: { why: 'blocked' | 'refused' | 'waiting' } | Failure): Failure => {
    if (!('why' in out)) return out;
    if (out.why === 'blocked') deps.waits(conversation);
    return refused('chat_blocked');
  };

  /** The new words go sealed under the next revision, with the same files sealed again beside them. */
  const edit: Api['edit'] = async (conversation, message, body, mentions) => {
    const m = deps.shown(message);
    // In a group the message itself says: one sent sealed is edited sealed, and one sent before the group had keys as it was.
    if (typeof body !== 'string') return api.edit(conversation, message, body, mentions);
    if (!m?.sealed) {
      const one = await deps.isDirect(conversation);
      if (typeof one !== 'boolean') return one;
      if (!one) return api.edit(conversation, message, body, mentions);
    }
    if (session === null) return refused('chat_encrypted');
    if (!m?.sealed) return refused('not_editable');
    const said = await deps.content(conversation, m.sender.id, m.clientId, m.sealed);
    // One whose files cannot be opened is not edited: its list could not be sealed again.
    if (said === null || !('text' in said) || (m.attachments?.length && !said.files)) return refused('not_editable');
    const revision = (m.sealed.revision ?? 0) + 1;
    const out = await session.seal(conversation, m.clientId, { text: body }, m.sealed.replyTo ?? undefined, said.files ?? undefined, revision);
    return out.ok ? api.edit(conversation, message, { ...out.sealed, revision }, mentions, written(body, 'all')) : unsealed(conversation, out);
  };

  const react: Api['react'] = async (conversation, message, emoji) => {
    // A reaction never makes a group's keys: in one without any it stays readable.
    if (typeof emoji !== 'string') return api.react(conversation, message, emoji);
    const one = await deps.isDirect(conversation);
    if (one !== true && !await deps.hasKeys(conversation)) return typeof one === 'boolean' ? api.react(conversation, message, emoji) : one;
    if (session === null) return refused('chat_encrypted');
    const out = await session.sealReaction(conversation, message, emoji);
    return out.ok ? api.react(conversation, message, out.sealed) : unsealed(conversation, out);
  };

  /** The sealed reactions opened and put with the readable ones; one that does not open is not shown. */
  async function reactions(m: ChatMessage): Promise<ChatMessage> {
    if (!m.sealedReactions?.length || m.deleted || session === null) return m;
    const opened = await Promise.all(m.sealedReactions.map(async (r) => ({ user: r.user, emoji: await session.openReaction(m.conversationId, m.id, r) })));
    const all: Reaction[] = (m.reactions ?? []).map((r) => ({ emoji: r.emoji, users: [...r.users] }));
    for (const { user, emoji } of opened) {
      if (emoji === null || all.some((r) => r.users.some((u) => u.id === user.id))) continue;
      const same = all.find((r) => r.emoji === emoji);
      if (same === undefined) all.push({ emoji, users: [user] }); else same.users.push(user);
    }
    return { ...m, reactions: all };
  }

  return { edit, react, reactions };
}
