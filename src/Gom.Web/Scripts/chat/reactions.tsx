import type { Conversation, Failure, User } from '../api.js';
import { leave } from '../motion.js';
import { say } from '../say.js';
import { Avatar } from '../view/ui.js';
import type { Shown } from './model.js';
import type { Page } from './page.js';

/** The reactions the server accepts, in the order they are offered. */
export const EMOJI = ['👍', '❤️', '😆', '😮', '😢', '😡'] as const;
/** What a double tap on a message chooses. */
export const HEART = EMOJI[1];

/** What reactions need from the page around them. */
export interface ReactionsContext {
  me(): User | null;
  chat(conversation: string): Conversation | undefined;
  memberPicture(conversation: string, userId: string): string | null | undefined;
  closeMenu(): void;
  /** Shows why a reaction did not take, or clears what was shown. */
  error(failure: Failure | null): void;
}

/** The reactions under a message, and the card of who chose each. */
export function createReactions(page: Page, chat: ReactionsContext) {
  const { root, api, deps } = page;
  /** The card of who reacted that a finger opened (a mouse or the keyboard shows it by hovering or focusing the chip instead). */
  const whoOpen$ = page.held<{ id: string; emoji: string } | null>(null);

  /** Someone who reacted, as their badge shows them: you by your own picture, others by their group's or the 1:1 chat's. */
  const reactorPicture = (conversation: string, id: string): string | null | undefined => id === chat.me()?.id ? chat.me()?.avatar
    : chat.memberPicture(conversation, id) ?? (chat.chat(conversation)?.peer?.id === id ? chat.chat(conversation)?.peer?.avatar : null);

  /**
   * The reactions under a message: each emoji with how many chose it; yours is marked. Beside each chip is the card of who chose it,
   * shown while a mouse hovers or the keyboard focuses the chip (CSS), or opened by a finger's tap. A click with a mouse chooses the
   * emoji or takes yours back; a finger does that from the message's menu or a double tap, since its tap opens the card.
   */
  const chips = (m: Shown) => m.deleted || !m.reactions || m.reactions.length === 0 ? null : (
    <div class="reacts">{m.reactions.map((r) => {
      const mine = r.users.some((u) => u.id === chat.me()?.id);
      const open = whoOpen$.value?.id === m.id && whoOpen$.value.emoji === r.emoji;
      return (
        <span key={r.emoji} class="chipbox" onPointerEnter={placeWho} onFocusIn={placeWho} onPointerLeave={unhush} onFocusOut={unhush}>
          <button class={`chip ${mine ? 'mine' : ''}`} type="button" data-chip={r.emoji} aria-pressed={mine ? 'true' : 'false'}
            aria-label={`${r.emoji}: ${r.users.map((u) => u.id === chat.me()?.id ? say.common.you : u.displayName).join(', ')}`}
            onKeyDown={(e) => { if (e.key !== 'Escape') return; if (open) { e.stopPropagation(); closeWho(); } else e.currentTarget.closest('.chipbox')?.toggleAttribute('data-hush', true); }}
            onClick={(e) => tapChip(e, m, r.emoji, mine)}>{r.emoji}<span>{r.users.length}</span></button>
          <div class="who-pop" aria-hidden="true" data-open={open ? '' : undefined}><div class="who-head"><span>{r.emoji}</span><span>{r.users.length}</span></div><ul>{r.users.map((u) => u.id === chat.me()?.id
            ? <li key={u.id} class="own" data-remove="" onClick={() => removeMine(m)}><Avatar name={chat.me()!.displayName} picture={reactorPicture(m.conversationId, u.id)} small /><span class="two"><span>{say.common.you}</span><span class="rm">{deps.coarsePointer() ? say.chat.tapToRemove : say.chat.clickToRemove}</span></span></li>
            : <li key={u.id}><Avatar name={u.displayName} picture={reactorPicture(m.conversationId, u.id)} small /><span>{u.displayName}</span></li>)}</ul></div></span>
      );
    })}</div>
  );

  /** Chooses an emoji for a message, or (null) takes yours back. The change comes back through the stream and is drawn then. */
  async function setReaction(m: Shown, emoji: string | null): Promise<void> {
    chat.closeMenu();
    const result = emoji === null ? await api.unreact(m.conversationId, m.id) : await api.react(m.conversationId, m.id, emoji);
    if (!result.ok) { chat.error(result); return; }
    chat.error(null);
  }

  /**
   * Your own row in a reaction's card was pressed (a finger or a mouse): takes your reaction back, as the chip does with a mouse. A card a
   * finger opened closes as it goes, as Messenger's does; a mouse's card goes with the chip.
   */
  function removeMine(m: Shown): void {
    if (whoOpen$.value !== null) closeWho();
    void setReaction(m, null);
  }

  /** A chip pressed: with a finger it opens (or, pressed again, closes) the card of who chose that emoji; with a mouse or a key it chooses. */
  function tapChip(e: MouseEvent, m: Shown, emoji: string, mine: boolean): void {
    if (!deps.coarsePointer()) { void setReaction(m, mine ? null : emoji); return; }
    if (whoOpen$.value?.id === m.id && whoOpen$.value.emoji === emoji) { closeWho(); return; }
    whoOpen$.value = { id: m.id, emoji };
    page.flush();
    placeWho({ currentTarget: (e.currentTarget as HTMLElement).closest('.chipbox') });
    document.addEventListener('pointerdown', pressOutsideWho, true);
  }

  /**
   * A press anywhere but the open card's chip closes it, and still does what it presses (the header, the message field, a link). Heard on
   * the whole document while a card is open, as a shade could not cover the page from inside a message row.
   */
  function pressOutsideWho(e: PointerEvent): void {
    if ((e.target as Element | null)?.closest?.('.chipbox')?.querySelector('.who-pop[data-open]')) return;   // its own chip: the tap toggles
    closeWho();
  }

  /** The finger's card closed (a press elsewhere, the chip again, Escape): it shrinks a little and fades, as a menu does on a computer. */
  function closeWho(): void {
    document.removeEventListener('pointerdown', pressOutsideWho, true);
    leave(root.querySelector('.who-pop[data-open]'), [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }], 100, () => { whoOpen$.value = null; });
  }

  /**
   * Places a chip's card before it shows: above the chip, or below it when the messages pane has no room above; and on the chip's own
   * side (its bubble's corner), or the other side when that would leave the messages pane (on a computer the list and the info pane sit
   * beside it, and the pane clips what leaves it) or the screen. Measured hidden, so the numbers stay in the stylesheet.
   */
  function placeWho(e: { currentTarget: EventTarget | null }): void {
    const box = e.currentTarget as HTMLElement | null;
    const pop = box?.querySelector<HTMLElement>('.who-pop');
    if (!box || !pop) return;
    pop.removeAttribute('data-below');
    pop.removeAttribute('data-flip');
    pop.toggleAttribute('data-measure', true);
    const card = pop.getBoundingClientRect();
    pop.removeAttribute('data-measure');
    const pane = box.closest('.msgs')?.getBoundingClientRect();
    if (pane && card.top < pane.top) pop.toggleAttribute('data-below', true);
    const [from, to] = [Math.max(0, pane?.left ?? 0), Math.min(document.documentElement.clientWidth, pane?.right ?? Infinity)];
    if (card.left < from || card.right > to) pop.toggleAttribute('data-flip', true);
  }

  /** Escape hid a hover card; it may show again once the pointer or the focus has left its chip. */
  const unhush = (e: Event): void => { (e.currentTarget as HTMLElement).removeAttribute('data-hush'); };

  /** The emoji whose card a finger opened on this message, if one is. */
  const openOn = (message: string): string | null => whoOpen$.value?.id === message ? whoOpen$.value.emoji : null;

  return { chips, openOn, set: setReaction };
}
