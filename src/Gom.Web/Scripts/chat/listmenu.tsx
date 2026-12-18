import type { Conversation, Result } from '../api.js';
import { leaveAsk } from '../groupleave.js';
import * as icons from '../view/icons.js';
import { PRESS_SLOP_PX, endsHold, focusMenu, openedByHold, pressOnShade } from '../menu.js';
import { MenuItem } from '../view/menu.js';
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
  const { root, api, deps, fail } = page;
  /** The "..." menu of one conversation in the list; `confirming` while it asks before deleting the conversation for you, or before leaving a group. */
  const rowMenu$ = page.held<{ id: string; confirming: 'clear' | 'leave' | null; at?: { x: number; y: number } } | null>(null);

  /** The conversation just hidden, while "Hoàn tác" is offered (UNDO_HIDE_MS), and the timer that takes the offer away. */
  const undoHide$ = page.held<{ id: string; timer: number } | null>(null);

  function openRowMenu(id: string, at: { x: number; y: number }): void {
    if (rowMenu$.value?.id === id) return;   // the press and the browser's own long-press event both ask; the first one opens it
    chat.closeMenu();
    rowMenu$.value = { id, confirming: null, at: deps.coarsePointer() ? undefined : at };
    page.flush();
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
    const id = rowMenu$.value?.id;
    rowMenu$.value = null;
    page.flush();
    if (id !== undefined) root.querySelector<HTMLElement>(`[data-row-menu="${id}"]`)?.focus();
  }

  /** Leaving a group, asked inside the list's menu: a leader with others is told to hand over first, with nothing to confirm. */
  const leaveAsking = (c: Conversation) => {
    const ask = leaveAsk(c.role, (c.memberCount ?? 0) > 1);
    return ask.handOver ? (
      <>
        <p data-leave-note="">{ask.note}</p>
        <div class="ask"><button class="btn small" type="button" data-cancel-leave="" onClick={closeRowMenu}>{say.common.close}</button></div>
      </>
    ) : (
      <>
        <p>{say.chat.leaveQ}</p><p class="hint">{ask.note}</p>
        <div class="ask"><button class="btn small danger" type="button" data-confirm-leave="" onClick={() => { rowMenu$.value = null; void chat.leaveGroup(c.id); }}>{say.common.leaveGroup}</button>
          <button class="btn secondary small" type="button" data-cancel-leave="" onClick={closeRowMenu}>{say.chat.stay}</button></div>
      </>
    );
  };

  /** The menu's items in groups that belong together, a line between each; a group with nothing for this chat is left out. */
  const groups = (c: Conversation, friend: string | null, unread: boolean) => {
    const announce = c.kind === 'announce';
    return [
      [
        chat.callable(c) ? <MenuItem attr="call-chat" icon={icons.call()} label={say.calls.callShort} run={() => { rowMenu$.value = null; chat.call(c); }} /> : null,
        friend === null ? null : <a class="mi" role="menuitem" href={`/groups/new?with=${encodeURIComponent(friend)}`} data-group-with="">{icons.users()}<span>{say.chat.groupWith(c.title)}</span></a>,
      ],
      [
        announce ? null : c.pinned ? <MenuItem attr="unpin-chat" icon={icons.pin()} label={say.chat.unpinChat} run={() => void setPinned(c, false)} />
          : <MenuItem attr="pin-chat" icon={icons.pin()} label={say.chat.pinChat} run={() => void setPinned(c, true)} />,
        ...moves(c),
        unread ? <MenuItem attr="mark-read" icon={icons.checks()} label={say.chat.markRead} run={() => void markAllRead(c)} />
          : <MenuItem attr="mark-unread" icon={icons.unread()} label={say.chat.markUnread} run={() => void setMarkedUnread(c)} />,
        chat.isMuted(c) ? <MenuItem attr="unmute-chat" icon={icons.bell()} label={say.common.unmute} run={() => { rowMenu$.value = null; chat.bell(c); }} />
          : <MenuItem attr="mute-chat" icon={icons.bellOff()} label={say.common.mute} run={() => { rowMenu$.value = null; chat.bell(c); }} />,
      ],
      announce ? [] : [
        <MenuItem attr="look-chat" icon={icons.palette()} label={say.chat.lookMenu} run={() => { rowMenu$.value = null; chat.look(c); }} />,
        <MenuItem attr="words-chat" icon={c.wordsHidden ? icons.unlock() : icons.lock()} label={c.wordsHidden ? say.chat.showWords : say.chat.hideWords} run={() => void rowAction(api.setWordsHidden(c.id, c.wordsHidden !== true))} />,
        c.hidden ? <MenuItem attr="unhide-chat" icon={icons.eye()} label={say.chat.unhide} run={() => void rowAction(api.setHidden(c.id, false))} />
          : <MenuItem attr="hide-chat" icon={icons.eyeOff()} label={say.chat.hide} run={() => void hideConversation(c)} />,
      ],
      announce ? [] : [
        c.kind === 'direct' && c.peer !== null && !c.peer.deleted ? <MenuItem attr="block-chat" icon={icons.block()} label={say.common.block} run={() => { rowMenu$.value = null; chat.askBlock(c.peer!.id); }} danger /> : null,
        c.kind === 'group' ? <MenuItem attr="leave-chat" icon={icons.signOut()} label={say.common.leaveGroup} run={() => { rowMenu$.value = { ...rowMenu$.value!, confirming: 'leave' }; page.flush(); root.querySelector<HTMLElement>('[data-confirm-leave], [data-cancel-leave]')?.focus(); }} danger /> : null,
        <MenuItem attr="clear-chat" icon={icons.trash()} label={say.chat.clear} run={() => { rowMenu$.value = { ...rowMenu$.value!, confirming: 'clear' }; page.flush(); root.querySelector<HTMLElement>('[data-confirm-clear]')?.focus(); }} danger />,
      ],
    ].filter((items) => items.some((item) => item !== null)).map((items, i) => <div key={i} class="mi-group">{items}</div>);
  };

  const rowMenuView = () => {
    const c = rowMenu$.value === null ? undefined : chat.chat(rowMenu$.value.id);
    if (c === undefined) return null;
    const unread = c.unread > 0 || c.markedUnread === true;
    const friend = c.kind === 'direct' && c.peer !== null && !c.peer.deleted && c.peer.gomId ? c.peer.gomId : null;
    return (
      <>
        <div class="scrim" data-scrim="" onPointerDown={pressOnShade} onClick={() => { if (!endsHold()) dismissMenu(root, closeRowMenu); }} />
        <div class="menu" role="menu" tabIndex={-1} aria-label={say.chat.optionsFor(c.title)} data-conversation-menu=""
          onKeyDown={(e) => { if (e.key === 'Escape') dismissMenu(root, closeRowMenu); }}>
          {rowMenu$.value!.confirming === 'clear' ? (
            <>
              <p>{say.chat.clearQ}</p>
              <div class="ask"><button class="btn small" type="button" data-confirm-clear="" onClick={() => void clearConversation(c)}>{say.chat.deleteForMe}</button>
                <button class="btn secondary small" type="button" data-cancel-clear="" onClick={closeRowMenu}>{say.common.cancel}</button></div>
            </>
          ) : rowMenu$.value!.confirming === 'leave' ? leaveAsking(c) : (
            <>
              <div class="items-grid">{groups(c, friend, unread)}</div>
              <button class="btn secondary small close-menu" type="button" data-close-row-menu="" onClick={() => dismissMenu(root, closeRowMenu)}>{say.common.close}</button>
            </>)}
        </div>
      </>
    );
  };

  /** A pinned conversation can move one place earlier or later (the menu's way of dragging a card). */
  const moves = (c: Conversation) => {
    if (!c.pinned || c.kind === 'announce') return [];
    const ids = chat.pinned().map((p) => p.id);
    const at = ids.indexOf(c.id);
    const moved = (to: number) => () => { const next = ids.filter((id) => id !== c.id); next.splice(to, 0, c.id); void rowAction(api.orderPins(next)); };
    return [
      at > 0 ? <MenuItem attr="move-earlier" icon={icons.back()} label={say.chat.moveEarlier} run={moved(at - 1)} /> : null,
      at >= 0 && at < ids.length - 1 ? <MenuItem attr="move-later" icon={icons.chevron()} label={say.chat.moveLater} run={moved(at + 1)} /> : null,
    ];
  };

  /** Each action: the server first, then the list as it now is (the other devices are told by the server). */
  async function rowAction(result: Promise<Result<void>>, after?: () => void): Promise<void> {
    rowMenu$.value = null;
    const done = await result;
    if (!done.ok) {
      if (done.error === 'pin_limit') { chat.note(say.chat.pinChatLimit); }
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
    if (undoHide$.value !== null) deps.timer.clear(undoHide$.value.timer);
    undoHide$.value = { id, timer: deps.timer.set(() => { undoHide$.value = null; }, UNDO_HIDE_MS) };
  }

  function undoHiding(): void {
    if (undoHide$.value === null) return;
    deps.timer.clear(undoHide$.value.timer);
    const { id } = undoHide$.value;
    undoHide$.value = null;
    void rowAction(api.setHidden(id, false));
  }

  const undoView = () => undoHide$.value === null ? null : (
    <div class="toast" role="status" data-undo-hide=""><span>{say.chat.hiddenToast}</span>
      <button class="btn secondary small" type="button" data-undo="" onClick={undoHiding}>{say.common.undo}</button></div>
  );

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
    isOpen: (): boolean => rowMenu$.value !== null,
    isOpenFor: (conversation: string): boolean => rowMenu$.value?.id === conversation,
    /** Where the open menu was asked for, for `menu.ts` to place it. */
    at: (): { x: number; y: number } | undefined => rowMenu$.value?.at,
  };
}
