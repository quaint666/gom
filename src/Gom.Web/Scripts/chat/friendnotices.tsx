import { html, nothing } from 'lit-html';
import { say } from '../say.js';
import { inLit } from '../view/inlit.js';
import type { Page } from './page.js';

/** What the notices need from the page around them. */
export interface FriendNoticesContext {
  /** Opens the one-to-one chat with this friend. */
  writeTo(gomId: string): Promise<void>;
  openFriends(): void;
}

/** Friend requests: the number on the contacts icon, and the notice that someone asked or became a friend. */
export function createFriendNotices(page: Page, chat: FriendNoticesContext) {
  const { api, deps, update } = page;
  /**
   * Friend requests waiting for this person's answer (Gom ID to name) and who is a friend: the contacts icon's number, and what a change
   * is compared with to say who is new. Null until the first look, so opening the page never announces what was already there.
   */
  let waiting: Map<string, string> | null = null;
  let friendIds: Set<string> | null = null;
  /** The notice that someone asked to be friends, or became one: what it says, and the tap that follows. It goes by itself. */
  let friendNotice: { text: string; action: string; run: () => void; timer: number } | null = null;
  const FRIEND_NOTICE_MS = 8000;

  function showFriendNotice(text: string, action: string, run: () => void): void {
    if (friendNotice !== null) deps.timer.clear(friendNotice.timer);
    const notice = { text, action, run, timer: deps.timer.set(() => { if (friendNotice === notice) { friendNotice = null; update(); } }, FRIEND_NOTICE_MS) };
    friendNotice = notice;
    update();
  }

  /**
   * Looks at the friend lists again. With `tell` (a frame said they changed), a request that was not there before and someone who
   * is a friend now and was not, are announced. A failure is ignored: this is only the badge and a notice.
   */
  async function refreshFriends(tell: boolean): Promise<void> {
    const result = await api.friends();
    if (!result.ok) return;
    const was = waiting, wasFriends = friendIds;
    waiting = new Map(result.data.incoming.map((p) => [p.gomId, p.displayName]));
    friendIds = new Set(result.data.friends.map((p) => p.gomId));
    if (tell && was !== null && wasFriends !== null) {
      const asker = result.data.incoming.filter((p) => !was.has(p.gomId)).at(-1);
      const friend = result.data.friends.find((p) => !wasFriends.has(p.gomId));
      if (friend !== undefined) showFriendNotice(say.friends.nowFriends(friend.displayName), say.chat.message, () => void chat.writeTo(friend.gomId));
      else if (asker !== undefined) showFriendNotice(say.friends.wantsFriend(asker.displayName), say.friends.see, () => chat.openFriends());
    }
    update();
  }

  /** The number on the contacts icon: how many requests wait for an answer. */
  const requestBadge = () => waiting === null || waiting.size === 0 ? nothing
    : html`<span class="badge" data-requests role="img" aria-label=${say.friends.requestCount(waiting.size)}>${waiting.size > 99 ? '99+' : waiting.size}</span>`;

  const friendNoticeView = () => friendNotice === null ? nothing : inLit(() => friendNotice === null ? null : (
    <div class="toast" role="status" data-friend-notice=""><span>{friendNotice.text}</span>
      <button class="btn small" type="button" data-friend-notice-do="" onClick={() => { const n = friendNotice!; deps.timer.clear(n.timer); friendNotice = null; update(); n.run(); }}>{friendNotice.action}</button></div>
  ));

  return { refresh: refreshFriends, badge: requestBadge, view: friendNoticeView };
}
