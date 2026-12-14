import { html, nothing } from 'lit-html';
import type { Conversation, Result } from '../api.js';
import { leaveAsk } from '../groupleave.js';
import * as icons from '../icons.js';
import { PRESS_SLOP_PX, endsHold, focusMenu, menuItem, openedByHold, pressOnShade } from '../menu.js';
import { dismissMenu } from '../motion.js';
import { say } from '../say.js';
import type { Page } from './page.js';

/** How long "Hoàn tác" stays after a conversation is hidden. */
const UNDO_HIDE_MS = 5000;
/** A finger held on a conversation in the list for this long opens its menu. */
const ROW_PRESS_MS = 500;

/** What the list's menu needs from the page around it. */
export interface ListMenuContext {
  chat(conversation: string): Conversation | undefined;
  closeMenu(): void;
  isMuted(c: Conversation): boolean;
  bell(c: Conversation): void;
  askBlock(userId: string): void;
  /** Whether a call can be started with this chat's person, and starting it. */
  callable(c: Conversation): boolean;
  call(c: Conversation): void;
  leaveGroup(conversation: string): Promise<void>;
  note(words: string): void;
  refreshList(): Promise<void>;
  /** Takes a conversation out of the list; with `thread`, what the page holds of its messages goes too. */
  forget(conversation: string, thread: boolean): void;
  /** Your colour and background sheet for it. */
  look(c: Conversation): void;
  /** Your pinned conversations, in your order (the announcements are not among them). */
  pinned(): Conversation[];
}

/** The "..." menu of a conversation in the list (also by right-click or a long press), in groups that belong together: call and group; pin and move; colour and hidden words; unread and mute; then what ends or hides it (hide, block, leave, delete for you), in red where it is dangerous. */
export function createListMenu(page: Page, chat: ListMenuContext) {
  const { root, api, deps, update, fail } = page;
  /** The "..." menu of one conversation in the list; `confirming` while it asks before deleting the conversation for you, or before leaving a group. */
  let rowMenu: { id: string; confirming: 'clear' | 'leave' | null; at?: { x: number; y: number } } | null = null;

  /** The conversation just hidden, while "Hoàn tác" is offered (UNDO_HIDE_MS), and the timer that takes the offer away. */
  let undoHide: { id: string; timer: number } | null = null;

  function openRowMenu(id: string, at: { x: number; y: number }): void {
    if (rowMenu?.id === id) return;   // the press and the browser's own long-press event both ask; the first one opens it
    chat.closeMenu();
    rowMenu = { id, confirming: null, at: deps.coarsePointer() ? undefined : at };
    update();
    focusMenu(root.querySelector<HTMLElement>('[data-conversation-menu]'));
  }

  let rowPress: { timer: number; x: number; y: number } | null = null;

  function rowPressStart(e: PointerEvent, id: string): void {
    rowPressEnd();
    if (e.pointerType !== 'touch') return;
    const at = { x: e.clientX, y: e.clientY };
    const timer = deps.timer.set(() => { rowPress = null; openedByHold(); openRowMenu(id, at); }, ROW_PRESS_MS);
    rowPress = { timer, ...at };
  }

  function rowPressMove(e: PointerEvent): void {
    if (rowPress !== null && Math.hypot(e.clientX - rowPress.x, e.clientY - rowPress.y) > PRESS_SLOP_PX) rowPressEnd();
  }

  function rowPressEnd(): void {
    if (rowPress === null) return;
    deps.timer.clear(rowPress.timer);
    rowPress = null;
  }

  /** A right-click opens the row's menu there; a finger's long press does too (its own link menu from the browser is held back). */
  function onRowContext(e: MouseEvent, id: string): void {
    e.preventDefault();
    if (deps.coarsePointer()) openedByHold();
    openRowMenu(id, { x: e.clientX, y: e.clientY });
  }

  function closeRowMenu(): void {
    const id = rowMenu?.id;
    rowMenu = null;
    update();
    if (id !== undefined) root.querySelector<HTMLElement>(`[data-row-menu="${id}"]`)?.focus();
  }

  /** Leaving a group, asked inside the list's menu: a leader with others is told to hand over first, with nothing to confirm. */
  const leaveAsking = (c: Conversation) => {
    const ask = leaveAsk(c.role, (c.memberCount ?? 0) > 1);
    return ask.handOver ? html`
        <p data-leave-note>${ask.note}</p>
        <div class="ask"><button class="btn small" type="button" data-cancel-leave @click=${closeRowMenu}>${say.common.close}</button></div>` : html`
        <p>${say.chat.leaveQ}</p><p class="hint">${ask.note}</p>
        <div class="ask"><button class="btn small danger" type="button" data-confirm-leave @click=${() => { rowMenu = null; void chat.leaveGroup(c.id); }}>${say.common.leaveGroup}</button>
        <button class="btn secondary small" type="button" data-cancel-leave @click=${closeRowMenu}>${say.chat.stay}</button></div>`;
  };

  /** The menu's items in groups that belong together, a line between each; a group with nothing for this chat is left out. */
  const groups = (c: Conversation, friend: string | null, unread: boolean) => {
    const announce = c.kind === 'announce';
    return [
      [
        chat.callable(c) ? menuItem('call-chat', icons.call(), say.calls.callShort, () => { rowMenu = null; chat.call(c); }) : nothing,
        friend === null ? nothing : html`<a class="mi" role="menuitem" href=${`/groups/new?with=${encodeURIComponent(friend)}`} data-group-with>${icons.users()}<span>${say.chat.groupWith(c.title)}</span></a>`,
      ],
      [
        announce ? nothing : c.pinned ? menuItem('unpin-chat', icons.pin(), say.chat.unpinChat, () => void setPinned(c, false)) : menuItem('pin-chat', icons.pin(), say.chat.pinChat, () => void setPinned(c, true)),
        moves(c),
        unread ? menuItem('mark-read', icons.checks(), say.chat.markRead, () => void markAllRead(c)) : menuItem('mark-unread', icons.unread(), say.chat.markUnread, () => void setMarkedUnread(c)),
        chat.isMuted(c) ? menuItem('unmute-chat', icons.bell(), say.common.unmute, () => { rowMenu = null; chat.bell(c); })
          : menuItem('mute-chat', icons.bellOff(), say.common.mute, () => { rowMenu = null; chat.bell(c); }),
      ],
      announce ? [] : [
        menuItem('look-chat', icons.palette(), say.chat.lookMenu, () => { rowMenu = null; chat.look(c); }),
        menuItem('words-chat', c.wordsHidden ? icons.unlock() : icons.lock(), c.wordsHidden ? say.chat.showWords : say.chat.hideWords, () => void rowAction(api.setWordsHidden(c.id, c.wordsHidden !== true))),
        c.hidden ? menuItem('unhide-chat', icons.eye(), say.chat.unhide, () => void rowAction(api.setHidden(c.id, false)))
          : menuItem('hide-chat', icons.eyeOff(), say.chat.hide, () => void hideConversation(c)),
      ],
      announce ? [] : [
        c.kind === 'direct' && c.peer !== null && !c.peer.deleted ? menuItem('block-chat', icons.block(), say.common.block, () => { rowMenu = null; chat.askBlock(c.peer!.id); }, true) : nothing,
        c.kind === 'group' ? menuItem('leave-chat', icons.signOut(), say.common.leaveGroup, () => { rowMenu = { ...rowMenu!, confirming: 'leave' }; update(); root.querySelector<HTMLElement>('[data-confirm-leave], [data-cancel-leave]')?.focus(); }, true) : nothing,
        menuItem('clear-chat', icons.trash(), say.chat.clear, () => { rowMenu = { ...rowMenu!, confirming: 'clear' }; update(); root.querySelector<HTMLElement>('[data-confirm-clear]')?.focus(); }, true),
      ],
    ].filter((items) => items.some((item) => item !== nothing)).map((items) => html`<div class="mi-group">${items}</div>`);
  };

  const rowMenuView = () => {
    const c = rowMenu === null ? undefined : chat.chat(rowMenu.id);
    if (c === undefined) return nothing;
    const unread = c.unread > 0 || c.markedUnread === true;
    const friend = c.kind === 'direct' && c.peer !== null && !c.peer.deleted && c.peer.gomId ? c.peer.gomId : null;
    return html`
      <div class="scrim" data-scrim @pointerdown=${pressOnShade} @click=${() => { if (!endsHold()) dismissMenu(root, closeRowMenu); }}></div>
      <div class="menu" role="menu" tabindex="-1" aria-label=${say.chat.optionsFor(c.title)} data-conversation-menu
        @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') dismissMenu(root, closeRowMenu); }}>
      ${rowMenu!.confirming === 'clear' ? html`
        <p>${say.chat.clearQ}</p>
        <div class="ask"><button class="btn small" type="button" data-confirm-clear @click=${() => void clearConversation(c)}>${say.chat.deleteForMe}</button>
        <button class="btn secondary small" type="button" data-cancel-clear @click=${closeRowMenu}>${say.common.cancel}</button></div>` : rowMenu!.confirming === 'leave' ? leaveAsking(c) : html`
        <div class="items-grid">${groups(c, friend, unread)}</div>
        <button class="btn secondary small close-menu" type="button" data-close-row-menu @click=${() => dismissMenu(root, closeRowMenu)}>${say.common.close}</button>`}
      </div>`;
  };

  /** A pinned conversation can move one place earlier or later (the menu's way of dragging a card). */
  const moves = (c: Conversation) => {
    if (!c.pinned || c.kind === 'announce') return nothing;
    const ids = chat.pinned().map((p) => p.id);
    const at = ids.indexOf(c.id);
    const moved = (to: number) => () => { const next = ids.filter((id) => id !== c.id); next.splice(to, 0, c.id); void rowAction(api.orderPins(next)); };
    return html`${at > 0 ? menuItem('move-earlier', icons.back(), say.chat.moveEarlier, moved(at - 1)) : nothing}${at >= 0 && at < ids.length - 1 ? menuItem('move-later', icons.chevron(), say.chat.moveLater, moved(at + 1)) : nothing}`;
  };

  /** Each action: the server first, then the list as it now is (the other devices are told by the server). */
  async function rowAction(result: Promise<Result<void>>, after?: () => void): Promise<void> {
    rowMenu = null;
    update();
    const done = await result;
    if (!done.ok) {
      if (done.error === 'pin_limit') { chat.note(say.chat.pinChatLimit); update(); }
      else fail(done);
      return;
    }
    after?.();
    await chat.refreshList();
  }

  const setPinned = (c: Conversation, on: boolean) => rowAction(api.setPinned(c.id, on));

  const setMarkedUnread = (c: Conversation) => rowAction(api.setMarkedUnread(c.id, true));

  /** "Mark as read": the read position moves to the end, which also clears a mark. */
  const markAllRead = (c: Conversation) => rowAction(api.markRead(c.id, Math.max(c.lastSeq, c.lastReadSeq)));

  /** Opening a hidden conversation brings it back to the list: on the page at once, then on the server (which tells your other devices). */
  function unhide(c: Conversation): void {
    c.hidden = false;
    void api.setHidden(c.id, false).then((done) => { if (!done.ok) fail(done); });
  }

  /** Leaves the list (and closes it, if it is open) until something new is said. */
  const hideConversation = (c: Conversation) => rowAction(api.setHidden(c.id, true), () => { chat.forget(c.id, false); offerUndoHide(c.id); });

  /** For a moment after hiding: "Hoàn tác", for the tap that was a mistake. */
  function offerUndoHide(id: string): void {
    if (undoHide !== null) deps.timer.clear(undoHide.timer);
    undoHide = { id, timer: deps.timer.set(() => { undoHide = null; update(); }, UNDO_HIDE_MS) };
  }

  function undoHiding(): void {
    if (undoHide === null) return;
    deps.timer.clear(undoHide.timer);
    const { id } = undoHide;
    undoHide = null;
    void rowAction(api.setHidden(id, false));
  }

  const undoView = () => undoHide === null ? nothing : html`
    <div class="toast" role="status" data-undo-hide><span>${say.chat.hiddenToast}</span>
      <button class="btn secondary small" type="button" data-undo @click=${undoHiding}>${say.common.undo}</button></div>`;

  const clearConversation = (c: Conversation) => rowAction(api.clearConversation(c.id), () => chat.forget(c.id, true));

  return {
    open: openRowMenu,
    context: onRowContext,
    pressStart: rowPressStart,
    pressMove: rowPressMove,
    pressEnd: rowPressEnd,
    view: rowMenuView,
    undoView,
    unhide,
    isOpen: (): boolean => rowMenu !== null,
    isOpenFor: (conversation: string): boolean => rowMenu?.id === conversation,
    /** Where the open menu was asked for, for `menu.ts` to place it. */
    at: (): { x: number; y: number } | undefined => rowMenu?.at,
  };
}
