import { Fragment } from 'preact';
import type { Conversation, Person } from '../api.js';
import * as icons from '../view/icons.js';
import { limits } from '../limits.js';
import { menuPoint } from '../menu.js';
import { fold, matches } from '../search.js';
import { say } from '../say.js';
import { Segmented, TabBar, AppBar, ErrorBox } from '../view/ui.js';
import { formatTime } from '../ui.js';
import { FriendRow, GroupRow } from './rows.js';
import { useFriends } from './store.js';

/** How many friends or groups "Gần đây" shows: the ones you last talked with. Fewer than that, and it would repeat the whole list. */
const RECENT = 5;

/** A name's letter for the A to Z headings: no accents, no capitals, and "Đ" is its own letter's cousin D. Anything else goes under "#". */
const letterOf = (name: string): string => { const f = fold(name).charAt(0).toUpperCase(); return /[A-Z]/.test(f) ? f : '#'; };

const byName = (a: string, b: string) => fold(a).localeCompare(fold(b), 'vi');

/** Friends A to Z, under a heading for each first letter. */
function FriendList({ rows }: { rows: Person[] }) {
  const sorted = [...rows].sort((a, b) => byName(a.displayName, b.displayName));
  const letters = [...new Set(sorted.map((p) => letterOf(p.displayName)))].sort((a, b) => a === '#' ? 1 : b === '#' ? -1 : a.localeCompare(b));
  return <>{letters.map((l) => (
    <Fragment key={l}>
      <h3 class="letter" data-letter={l}>{l}</h3>
      <ul class="list">{sorted.filter((p) => letterOf(p.displayName) === l).map((p) => <FriendRow key={p.gomId} p={p} />)}</ul>
    </Fragment>
  ))}</>;
}

/** The few talked with last, newest first; only those with a message (a friend never written to has no "last"). */
const recentOf = <T,>(rows: T[], when: (row: T) => string): T[] =>
  rows.filter((r) => when(r) !== '').sort((a, b) => when(b).localeCompare(when(a))).slice(0, RECENT);

/**
 * Friends or groups: "Gần đây", the five talked with last, then "Tất cả", everyone A to Z. With five or fewer there is no
 * "Gần đây" (it would repeat the list), and a search shows only what matches, A to Z.
 */
function Listing() {
  const { store } = useFriends();
  const tab = store.tab.value;
  const query = store.query.value;
  const lists = store.lists.value;
  const groups = store.groups.value;
  const friendsTab = tab === 'friends';
  const searching = query.trim() !== '';
  const total = friendsTab ? lists.friends.length : groups.length;
  const empty = total === 0 ? (friendsTab ? say.friends.noFriends : say.friends.noGroups) : say.friends.noMatch;
  const friends = lists.friends.filter((p) => matches(`${p.displayName} ${p.gomId}`, query));
  const groupRows = groups.filter((c) => matches(c.title ?? '', query)).sort((a, b) => byName(a.title ?? '', b.title ?? ''));
  const count = friendsTab ? friends.length : groupRows.length;
  const lastTalk = store.lastTalk.value;
  const recent = searching || total <= RECENT ? [] : friendsTab
    ? recentOf(lists.friends, (p) => lastTalk.get(p.gomId) ?? '')
    : recentOf(groups, (c) => c.lastMessage?.createdAt ?? '');
  const all = friendsTab ? <FriendList rows={friends} /> : <ul class="list">{groupRows.map((c) => <GroupRow key={c.id} c={c} />)}</ul>;
  return (
    <div role="tabpanel" aria-labelledby={`tab-${tab}`}>
      {count === 0 ? <p class="hint" data-empty="">{empty}</p> : recent.length === 0 ? all : (
        <>
          <h2 class="section" data-recent="">{say.common.recent}</h2>
          <ul class="list">{friendsTab ? (recent as Person[]).map((p) => <FriendRow key={p.gomId} p={p} />) : (recent as Conversation[]).map((c) => <GroupRow key={c.id} c={c} />)}</ul>
          <h2 class="section" data-all="">{say.friends.allCount(total)}</h2>
          {all}
        </>)}
    </div>
  );
}

/** The tinted row above the list: how many are waiting for an answer. It opens them on the right. */
function RequestsRow() {
  const { store, do: d } = useFriends();
  const n = store.lists.value.incoming.length;
  if (n === 0) return null;
  return (
    <button class="item board requests-row" type="button" data-action="open-requests" aria-current={store.detail.value?.kind === 'requests' ? 'true' : undefined}
      onClick={() => d.open({ kind: 'requests' })}>
      <span class="av">{icons.users()}</span><span class="t"><b>{say.friends.requestCount(n)}</b></span><span class="chev">{icons.chevron()}</span></button>
  );
}

const Folded = ({ title, mark, children }: { title: string; mark: string; children: preact.ComponentChildren[] }) => children.length === 0 ? null : (
  <details class="fold" data-fold={mark}><summary>{title} <span class="count">{children.length}</span></summary><ul class="list">{children}</ul></details>
);

const Who = ({ p, extra }: { p: Person; extra?: string }) => <div class="t"><b>{p.displayName}</b><small>@{p.gomId}{extra}</small></div>;

const SmallButton = ({ label, attr, run }: { label: string; attr: string; run: () => void }) =>
  <button class="btn secondary small" type="button" data-action={attr} onClick={run}>{label}</button>;

/** The left column: search and "+", the two tabs, the requests row, the list, and what is waiting or blocked. */
export function MenuColumn() {
  const { store, do: d, api } = useFriends();
  const tab = store.tab.value;
  const lists = store.lists.value;
  const find = tab === 'friends' ? say.friends.findFriends : say.friends.findGroups;
  return (
    <div class="settings-menu contacts-menu">
      <AppBar title={say.friends.title} />
      <div class="page">
        {store.detail.value === null ? <ErrorBox failure={store.error.value} /> : null}
        {store.user.value === null ? null : (
          <>
            <div class="contacts-find">
              <div class="searchfield input">{icons.search()}
                <input type="search" name="find" aria-label={find} placeholder={find} autocomplete="off" maxLength={limits().nameChars}
                  value={store.query.value} onInput={(e) => { store.query.value = e.currentTarget.value; }} /></div>
              <button class="ib plus" type="button" data-plus="" aria-label={say.friends.plus} aria-haspopup="menu" aria-expanded={store.plusMenu.value === null ? 'false' : 'true'}
                onClick={(e) => { store.menu.value = null; store.groupMenu.value = null; store.plusMenu.value = { at: menuPoint(e) }; }}>{icons.plus()}</button>
            </div>
            <Segmented name="contacts-tab" label={say.common.contacts} value={tab} options={[['friends', say.friends.friendsTab], ['groups', say.friends.groupsTab]] as const}
              onChange={(v) => { store.tab.value = v; store.menu.value = null; store.groupMenu.value = null; store.leaving.value = null; }} />
            {tab === 'friends' ? <RequestsRow /> : null}
            <Listing key={tab} />
            {tab === 'friends' ? (
              <>
                <Folded title={say.friends.outgoing} mark="outgoing">{lists.outgoing.map((p) => (
                  <li key={p.gomId} class="li" data-outgoing={p.gomId}><Who p={p} extra={` · ${formatTime(p.createdAt)}`} />
                    <SmallButton label={say.friends.withdraw} attr="cancel" run={() => void d.act(p.gomId, () => api.withdrawFriend(p.gomId))} /></li>))}</Folded>
                <Folded title={say.friends.blocked} mark="blocked">{store.blocked.value.map((p) => (
                  <li key={p.id} class="li" data-blocked={p.id}><div class="t"><b>{p.displayName}</b></div>
                    <SmallButton label={say.friends.unblock} attr="unblock" run={() => void d.act(p.id, () => api.unblock(p.id))} /></li>))}</Folded>
              </>) : null}
          </>)}
      </div>
      <TabBar active="contacts" />
    </div>
  );
}
