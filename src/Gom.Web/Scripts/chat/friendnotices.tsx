import { say } from '../say.js';
import type { Page } from './page.js';

/** What the notices need from the page around them. */
export interface FriendNoticesContext {
  /** Opens the one-to-one chat with this friend. */
  writeTo(gomId: string): Promise<void>;
  openFriends(): void;
  /** Someone asked who had not at an earlier look, however this page heard of it. */
  asked?: (name: string) => void;
}

/** Friend requests: the number on the contacts icon, and the notice that someone asked or became a friend. */
export function createFriendNotices(page: Page, chat: FriendNoticesContext) {
  const { api, deps } = page;
  /**
   * Friend requests waiting for this person's answer (Gom ID to name) and who is a friend: the contacts icon's number, and what a change
   * is compared with to say who is new. Null until the first look, so opening the page never announces what was already there.
   */
  const waiting$ = page.held<Map<string, string> | null>(null);
  const friendIds$ = page.held<Set<string> | null>(null);
  /** The notice that someone asked to be friends, or became one: what it says, and the tap that follows. It goes by itself. */
  const friendNotice$ = page.held<{ text: string; action: string; run: () => void; timer: number } | null>(null);
  const FRIEND_NOTICE_MS = 8000;

  function showFriendNotice(text: string, action: string, run: () => void): void {
    if (friendNotice$.value !== null) deps.timer.clear(friendNotice$.value.timer);
    const notice = { text, action, run, timer: deps.timer.set(() => { if (friendNotice$.value === notice) { friendNotice$.value = null; } }, FRIEND_NOTICE_MS) };
    friendNotice$.value = notice;
  }

  /**
   * Looks at the friend lists again. With `tell` (a frame said they changed), a request that was not there before and someone who
   * is a friend now and was not, are announced. A failure is ignored: this is only the badge and a notice.
   */
  async function refreshFriends(tell: boolean): Promise<void> {
    const result = await api.friends();
    if (!result.ok) return;
    const was = waiting$.value, wasFriends = friendIds$.value;
    waiting$.value = new Map(result.data.incoming.map((p) => [p.gomId, p.displayName]));
    friendIds$.value = new Set(result.data.friends.map((p) => p.gomId));
    if (was !== null) for (const p of result.data.incoming) if (!was.has(p.gomId)) chat.asked?.(p.displayName);
    if (tell && was !== null && wasFriends !== null) {
      const asker = result.data.incoming.filter((p) => !was.has(p.gomId)).at(-1);
      const friend = result.data.friends.find((p) => !wasFriends.has(p.gomId));
      if (friend !== undefined) showFriendNotice(say.friends.nowFriends(friend.displayName), say.chat.message, () => void chat.writeTo(friend.gomId));
      else if (asker !== undefined) showFriendNotice(say.friends.wantsFriend(asker.displayName), say.friends.see, () => chat.openFriends());
    }
  }

  /** The number on the contacts icon: how many requests wait for an answer. */
  const requestBadge = () => waiting$.value === null || waiting$.value.size === 0 ? null
    : <span class="badge" data-requests="" role="img" aria-label={say.friends.requestCount(waiting$.value.size)}>{waiting$.value.size > 99 ? '99+' : waiting$.value.size}</span>;

  const friendNoticeView = () => friendNotice$.value === null ? null : friendNotice$.value === null ? null : (
    <div class="toast" role="status" data-friend-notice=""><span>{friendNotice$.value.text}</span>
      <button class="btn small" type="button" data-friend-notice-do="" onClick={() => { const n = friendNotice$.value!; deps.timer.clear(n.timer); friendNotice$.value = null; n.run(); }}>{friendNotice$.value.action}</button></div>
  );

  return { refresh: refreshFriends, badge: requestBadge, view: friendNoticeView };
}
