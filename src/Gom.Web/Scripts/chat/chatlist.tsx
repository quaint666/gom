import { render, type ComponentChildren } from 'preact';
import type { Conversation, Person } from '../api.js';
import { menuPoint } from '../menu.js';
import { say } from '../say.js';
import * as icons from '../view/icons.js';
import { Avatar } from '../view/ui.js';
import type { CardsDrag } from './cardsdrag.js';
import { callPreview, listTime, missedByMe } from './model.js';

/** The rows of Home's list: pinned cards, conversations, and what a search by name finds. The page decides which; this draws them. */

/** What a row needs to know about its conversation, and what a tap or a hold on it does. */
export interface ListContext {
  me(): string | undefined;
  now(): Date;
  openId: string | null;
  isMuted(c: Conversation): boolean;
  /** What is typed and not sent there ('' when nothing). */
  unsent(c: Conversation): string;
  /** The last message as a line: who said it, and its words or what it carried. */
  lastLine(c: Conversation, last: NonNullable<Conversation['lastMessage']>): string;
  recalled(mine: boolean, name: string | null): string;
  onRow(e: MouseEvent, id: string): void;
  menu: {
    context(e: MouseEvent, id: string): void;
    pressStart(e: PointerEvent, id: string): void;
    pressMove(e: PointerEvent): void;
    pressEnd(): void;
    isOpenFor(id: string): boolean;
    open(id: string, at: { x: number; y: number }): void;
  };
  drag: CardsDrag;
  chatWith(gomId: string): void;
}

/** What the list shows: the unread ones, Home (the notice board, the pinned cards, the rest), or what a search found. */
export type ListShown =
  | { kind: 'unread'; chats: Conversation[] }
  | { kind: 'home'; board: Conversation[]; pinned: Conversation[]; rest: Conversation[] }
  | { kind: 'found'; directs: Conversation[]; others: Person[]; groups: Conversation[]; hidden: Conversation[] };

/** A conversation's picture: a megaphone for the announcements, else its picture or initials. */
export const ChatAvatar = ({ c, big = false }: { c: Conversation; big?: boolean }) => c.kind === 'announce'
  ? <div class={`av a1 ${big ? 'xl' : ''}`} aria-hidden="true">{icons.megaphone()}</div>
  : <Avatar name={c.title ?? '?'} picture={c.kind === 'group' ? c.avatar : c.peer?.avatar} big={big} />;

function preview(c: Conversation, list: ListContext): ComponentChildren {
  if (c.wordsHidden === true && c.kind !== 'announce') return say.chat.wordsHidden;
  const draft = list.unsent(c);
  if (draft !== '') return <><b class="draft">{say.chat.draft}</b> {draft}</>;
  const last = c.lastMessage;
  if (last === null) return say.chat.noMessagesYet;
  if (last.deleted) return list.recalled(last.sender.id === list.me(), c.kind === 'group' ? last.sender.displayName : null);
  if (last.call) return callPreview(last.call, list.me() ?? '');
  return list.lastLine(c, last);
}

/** The count of unread messages, or the dot of a chat marked unread. */
function Unread({ c, muted }: { c: Conversation; muted: boolean }) {
  if (c.unread > 0) return <span class={`badge ${muted ? 'muted' : ''}`} aria-label={say.chat.unreadCount(c.unread)}>{c.unread > 99 ? '99+' : c.unread}</span>;
  return c.markedUnread ? <span class={`badge dot ${muted ? 'muted' : ''}`} data-marked-unread="" role="img" aria-label={say.chat.markUnread} /> : null;
}

const MoreButton = ({ c, list }: { c: Conversation; list: ListContext }) => (
  <button class="ib row-more" type="button" data-row-menu={c.id} aria-label={say.chat.optionsFor(c.title)} aria-haspopup="menu"
    aria-expanded={list.menu.isOpenFor(c.id) ? 'true' : 'false'} onClick={(e) => list.menu.open(c.id, menuPoint(e))}>{icons.more()}</button>
);

/** A tap opens the conversation; a right click or a held finger opens its menu. */
const presses = (c: Conversation, list: ListContext) => ({
  onClick: (e: MouseEvent) => list.onRow(e, c.id),
  onContextMenu: (e: MouseEvent) => list.menu.context(e, c.id),
  onPointerDown: (e: PointerEvent) => list.menu.pressStart(e, c.id),
  onPointerMove: list.menu.pressMove,
  onPointerUp: list.menu.pressEnd,
  onPointerCancel: list.menu.pressEnd,
  onPointerLeave: list.menu.pressEnd,
});

const unreadClass = (c: Conversation): string => c.unread > 0 || c.markedUnread ? 'unread' : '';

function Card({ c, list }: { c: Conversation; list: ListContext }) {
  return (
    <li class="row hcard-cell">
      <a class={`hcard ${unreadClass(c)} ${c.id === list.openId ? 'active' : ''}`} href={`/c/${c.id}`} data-chat={c.id} data-card="" data-palette={c.myPalette ?? c.palette ?? undefined}
        aria-current={c.id === list.openId ? 'page' : undefined} {...presses(c, list)}>
        <span class={`hcard-face ${c.kind === 'group' ? 'sq' : ''}`}><ChatAvatar c={c} /></span>
        <span class="nm">{c.title ?? '…'}</span>
        <span class="pv">{preview(c, list)}</span>
        <Unread c={c} muted={list.isMuted(c)} />
      </a>
      <MoreButton c={c} list={list} />
    </li>
  );
}

function Row({ c, list }: { c: Conversation; list: ListContext }) {
  const muted = list.isMuted(c);
  const palette = c.myPalette ?? c.palette;
  // A call as the last message is marked with its direction, unless words not sent stand in its place.
  const call = list.unsent(c) === '' ? c.lastMessage?.call : undefined;
  return (
    <li class={`row ${c.kind === 'announce' ? 'board-row' : ''}`}>
      <a class={`item ${c.kind === 'announce' ? 'board' : ''} ${unreadClass(c)} ${c.id === list.openId ? 'active' : ''}`} href={`/c/${c.id}`} data-chat={c.id}
        aria-current={c.id === list.openId ? 'page' : undefined} {...presses(c, list)}>
        <ChatAvatar c={c} />
        <div class="im">
          <div class="l1">{c.pinned ? <span class="pin-mark" role="img" aria-label={say.chat.pinnedMark}>{icons.pin()}</span> : null}<span class="nm">{c.title ?? '…'}</span>
            {palette ? <span class="look-dot" data-palette={palette} role="img" aria-label={say.chat.ownLook} /> : null}
            {c.lastMessage ? <span class="tm">{listTime(c.lastMessage.createdAt, list.now())}</span> : null}</div>
          <div class="l2"><span class={`pv ${call && missedByMe(call, list.me() ?? '') ? 'missed-call' : ''}`}>{call ? (call.callerId === list.me() ? icons.callOut() : icons.callIn()) : null}{preview(c, list)}</span>
            {muted ? <span class="mute-mark" role="img" aria-label={say.chat.mutedMark}>{icons.bellOff()}</span> : null}
            {c.mentioned ? <span class="badge at" data-mentioned="" role="img" aria-label={say.chat.mentionedYou}>@</span> : null}
            <Unread c={c} muted={muted} /></div>
        </div>
      </a>
      <MoreButton c={c} list={list} />
    </li>
  );
}

/** A friend the search found who has no conversation with you yet: a tap makes it and opens it. */
const FriendRow = ({ f, list }: { f: Person; list: ListContext }) => (
  <li class="row"><button type="button" class="item" data-start-chat={f.gomId} onClick={() => list.chatWith(f.gomId)}>
    <Avatar name={f.displayName} picture={f.avatar} />
    <div class="im"><div class="l1"><span class="nm">{f.displayName}</span></div><div class="l2"><span class="pv">@{f.gomId}</span></div></div></button></li>
);

const rows = (chats: Conversation[], list: ListContext) => chats.map((c) => <Row key={c.id} c={c} list={list} />);

function ChatList({ shown, list }: { shown: ListShown; list: ListContext }) {
  if (shown.kind === 'unread') return <ul class="rows">{rows(shown.chats, list)}</ul>;
  if (shown.kind === 'home') {
    const { drag } = list;
    return (
      <>
        {shown.board.length === 0 ? null : <ul key="board" class="rows">{rows(shown.board, list)}</ul>}
        {shown.pinned.length === 0 ? null : (
          <ul key="cards" class="cards" data-cards="" onPointerDown={drag.down} onPointerMove={drag.move} onPointerUp={drag.up} onPointerCancel={drag.cancel} onClickCapture={drag.click}>
            {shown.pinned.map((c) => <Card key={c.id} c={c} list={list} />)}</ul>)}
        <ul key="rest" class="rows">{rows(shown.rest, list)}</ul>
      </>
    );
  }
  const { directs, others, groups, hidden } = shown;
  // One scroller for all, so each part follows the one before instead of splitting the pane.
  return (
    <>
      {directs.length === 0 && others.length === 0 ? null : (
        <>
          <h3 class="hidden-label" data-found-friends="">{say.chat.foundFriends}</h3>
          <ul class="rows">{rows(directs, list)}{others.map((f) => <FriendRow key={f.gomId} f={f} list={list} />)}</ul>
        </>)}
      {groups.length === 0 ? null : <><h3 class="hidden-label" data-found-groups="">{say.chat.foundGroups}</h3><ul class="rows">{rows(groups, list)}</ul></>}
      {hidden.length === 0 ? null : <><h3 class="hidden-label" data-hidden-label="">{say.chat.hiddenLabel}</h3><ul class="rows" data-hidden-list="">{rows(hidden, list)}</ul></>}
    </>
  );
}

/** Draws the list into its scroller, which the page (still lit-html) leaves empty. */
export function drawChatList(box: Element, shown: ListShown, list: ListContext): void {
  render(<ChatList shown={shown} list={list} />, box as HTMLElement);
}

