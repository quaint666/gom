import { PRESS_SLOP_PX, openedByHold } from '../menu.js';
import { motionAllowed } from '../motion.js';
import { SWIPE_READY, swipeReady, swiped } from '../swipe.js';
import type { Shown } from './model.js';
import type { Page } from './page.js';
import { HEART } from './reactions.js';

/** A finger held on a message for this long opens its menu. */
const LONG_PRESS_MS = 450;
/** Two taps on one message this close together (in milliseconds) are a double tap. */
const DOUBLE_TAP_MS = 300;

/** What a touch on a message can ask of the page. */
export interface GesturesContext {
  myId(): string | undefined;
  /** Opens the message's menu: beside the pointer when `at` is given. */
  openMenu(m: Shown, at?: { x: number; y: number }): void;
  reply(m: Shown): void;
  heart(m: Shown): void;
}

/** A message under a finger or a mouse: right-click or hold for its menu, swipe to answer, tap twice for a heart. */
export function createGestures(page: Page, chat: GesturesContext) {
  const { deps } = page;
  /** Right-click (or the context-menu key) on a message that has a menu opens it there, instead of the browser's own. */
  function onContext(e: MouseEvent, m: Shown, hasMenu: boolean): void {
    if (!hasMenu) return;
    // On an address, the browser's own menu (open, copy the address) is the one wanted.
    if (!deps.coarsePointer() && (e.target as Element | null)?.closest?.('a.ext')) return;
    e.preventDefault();
    chat.openMenu(m, { x: e.clientX, y: e.clientY });
  }

  let press: { timer: number; x: number; y: number } | null = null;

  function pressStart(e: PointerEvent, m: Shown, hasMenu: boolean): void {
    pressEnd();
    if (!hasMenu || e.pointerType !== 'touch') return;
    const timer = deps.timer.set(() => { press = null; openedByHold(); chat.openMenu(m); }, LONG_PRESS_MS);
    press = { timer, x: e.clientX, y: e.clientY };
  }

  function pressMove(e: PointerEvent): void {
    if (press !== null && Math.hypot(e.clientX - press.x, e.clientY - press.y) > PRESS_SLOP_PX) pressEnd();
  }

  function pressEnd(): void {
    if (press === null) return;
    deps.timer.clear(press.timer);
    press = null;
  }

  /**
   * Swipe to reply (a phone): a finger that drags a message sideways, someone else's to the right and your own to the left, moves it
   * with the finger and brings in a round reply arrow on the side it leaves; letting go past `SWIPE_READY` starts the reply, as
   * "Trả lời" in the menu does. A finger that first moves up or down is scrolling, and one that moves the other way is not a swipe.
   * The row moves through a custom property (the page's policy allows no style attribute) and only while it is dragged.
   */
  let swipe: { row: HTMLElement; m: Shown; mine: boolean; x: number; y: number; moved: number; live: boolean } | null = null;

  function swipeStart(e: PointerEvent, m: Shown, mine: boolean, hasMenu: boolean): void {
    swipeEnd(false);
    if (!hasMenu || e.pointerType !== 'touch' || !deps.coarsePointer()) return;
    // Dragging a player's slider is seeking.
    if ((e.target as Element | null)?.closest?.('input, audio, video')) return;
    const row = (e.currentTarget as Element | null)?.closest<HTMLElement>('.mrow') ?? null;
    if (row !== null) swipe = { row, m, mine, x: e.clientX, y: e.clientY, moved: 0, live: false };
  }

  function swipeMove(e: PointerEvent): void {
    if (swipe === null) return;
    const dx = e.clientX - swipe.x;
    const dy = e.clientY - swipe.y;
    if (!swipe.live) {
      if (Math.hypot(dx, dy) <= PRESS_SLOP_PX) return;
      if (Math.abs(dy) >= Math.abs(dx) || swiped(dx, swipe.mine) === 0) { swipe = null; return; }
      swipe.live = true;
      lastTap = null;
      swipe.row.classList.add('swiping');
    }
    swipe.moved = swiped(dx, swipe.mine);
    swipe.row.style.setProperty('--swipe', `${swipe.mine ? -swipe.moved : swipe.moved}px`);
    swipe.row.style.setProperty('--swipe-on', String(Math.min(1, swipe.moved / SWIPE_READY)));
    swipe.row.toggleAttribute('data-swipe-ready', swipeReady(swipe.moved));
  }

  /** The finger lifted (`release`) or the touch was taken away (a scroll the browser started, a call). */
  function swipeEnd(release: boolean): void {
    const s = swipe;
    swipe = null;
    if (s === null || !s.live) return;
    const from = s.mine ? -s.moved : s.moved;
    s.row.classList.remove('swiping');
    s.row.removeAttribute('data-swipe-ready');
    s.row.style.removeProperty('--swipe');
    s.row.style.removeProperty('--swipe-on');
    // The row comes back: it was moved only while dragged, so there is nothing left to undo at rest.
    if (typeof s.row.animate === 'function' && motionAllowed()) s.row.animate([{ left: `${from}px` }, { left: '0px' }], { duration: 160, easing: 'ease-out' });
    if (release && swipeReady(s.moved)) chat.reply(s.m);
  }

  let lastTap: { id: string; at: number } | null = null;

  /**
   * A double tap with a finger hearts the message, as Messenger does: it adds ❤️ (and replaces another reaction of yours) and never takes
   * one back. A tap that has a meaning of its own (a picture, a link, a quote, a button, a player) is not counted. Called as the finger
   * lifts, before the press is ended: a press is kept only for a finger, and still there means it was a plain tap, not a hold or a scroll.
   */
  function tapEnd(e: PointerEvent, m: Shown): void {
    if (press === null) return;
    const first = lastTap;
    lastTap = null;
    if ((e.target as Element | null)?.closest?.('a, button, video, audio, input, [data-audio]')) return;
    const at = deps.now().getTime();
    if (first === null || first.id !== m.id || at - first.at > DOUBLE_TAP_MS) { lastTap = { id: m.id, at }; return; }
    if (m.reactions?.some((r) => r.emoji === HEART && r.users.some((u) => u.id === chat.myId()))) return;
    chat.heart(m);
  }

  return { context: onContext, pressStart, pressMove, pressEnd, swipeStart, swipeMove, swipeEnd, tapEnd };
}
