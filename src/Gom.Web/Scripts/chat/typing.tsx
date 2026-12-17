import { nothing, type TemplateResult } from 'lit-html';
import type { Conversation, User } from '../api.js';
import { say } from '../say.js';
import { inLit } from '../view/inlit.js';
import type { Page } from './page.js';

/** "Is typing" stays on screen this long after the last sign of it (the page repeats the sign while its person types). */
const TYPING_SHOWN_MS = 5000;
/** While someone types, their page says so this often (the server allows one about every 2.5 s). */
const TYPING_REPEAT_MS = 3000;
/** The most names the typing line gives; the rest are counted. */
const TYPING_NAMES = 3;

/** What "is typing" needs from the page around it. */
export interface TypingContext {
  me(): User | null;
  openId(): string | null;
  kind(conversation: string): Conversation['kind'] | undefined;
  /** Says over the socket that you are typing. */
  tell(conversation: string): void;
}

/** "Is typing": saying so while you write, and the line that says who else is. */
export function createTyping(page: Page, chat: TypingContext) {
  const { deps, update } = page;
  /** Who is typing, per conversation, in the order they began (the line does not shuffle), each with the timer that ends it. */
  const typers = new Map<string, Map<string, { name: string; timer: number }>>();

  /** When this page last said that you are typing, per conversation. */
  const typedAt = new Map<string, number>();

  /** Tells the others that you are typing, at most every `TYPING_REPEAT_MS`. Not when you have turned read receipts off (it is the same switch). */
  function sayTyping(id: string): void {
    if (chat.me()?.readReceipts === false || chat.kind(id) === 'announce') return;   // nobody types in the announcements
    const now = deps.now().getTime();
    const last = typedAt.get(id);
    if (last !== undefined && now - last < TYPING_REPEAT_MS) return;
    typedAt.set(id, now);
    chat.tell(id);
  }

  /** Someone else is typing here: shown until `TYPING_SHOWN_MS` pass with no further sign, or their message arrives. */
  function showTyping(conversation: string, userId: string, name: string): void {
    if (userId === chat.me()?.id || chat.me()?.readReceipts === false) return;
    let here = typers.get(conversation);
    if (here === undefined) typers.set(conversation, here = new Map());
    const before = here.get(userId);
    if (before !== undefined) deps.timer.clear(before.timer);
    here.set(userId, { name, timer: deps.timer.set(() => stopTyping(conversation, userId), TYPING_SHOWN_MS) });   // an old key keeps its place
    if (conversation === chat.openId()) update();
  }

  function stopTyping(conversation: string, userId: string): void {
    const here = typers.get(conversation);
    const who = here?.get(userId);
    if (here === undefined || who === undefined) return;
    deps.timer.clear(who.timer);
    here.delete(userId);
    if (conversation === chat.openId()) update();
  }

  /** The line above the message field, drawn in the room kept under the newest message (nothing moves when it fills); a one-to-one chat leaves out the name. */
  const typingLine = (id: string, kind: Conversation['kind']): TemplateResult | typeof nothing => {
    if (chat.me()?.readReceipts === false) return nothing;
    const who = [...(typers.get(id)?.values() ?? [])];
    const text = who.length === 0 ? '' : kind === 'direct' ? say.chat.typingDirect
      : say.chat.typing(who.slice(0, TYPING_NAMES).map((w) => w.name).join(', '), Math.min(who.length, TYPING_NAMES), Math.max(0, who.length - TYPING_NAMES));
    return inLit(() => <div class="typing" data-typing="" role="status">{who.length === 0 ? null : <><span class="dots" aria-hidden="true"><i /><i /><i /></span><span>{text}</span></>}</div>);
  };

  return { say: sayTyping, show: showTyping, stop: stopTyping, line: typingLine };
}
