import { html, nothing, render, type TemplateResult } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import type { Api, Conversation, FriendLists, FriendRequest, Failure, Person, PersonCard, User } from '../api.js';
import * as icons from '../icons.js';
import { fold, matches } from '../search.js';
import { appBar, avatar, coverStrip, errorBox, formatTime, outside, tabBar } from '../ui.js';
import { dismissDialog } from '../motion.js';
import { limits } from '../limits.js';
import { focusMenu, forgetHold, menuItem, menuPoint, menuView, openedByHold, placeMenu } from '../menu.js';
import { say } from '../say.js';
import { leaveAsk } from '../groupleave.js';

/** How long the notice that someone is now a friend stays: long enough to tap "Nhắn tin". */
const NOW_FRIENDS_MS = 6000;

/** How many friends or groups "Gần đây" shows: the ones you last talked with. Fewer than that, and it would repeat the whole list. */
const RECENT = 5;

const NONE: FriendLists = { friends: [], incoming: [], outgoing: [] };

/** Contacts: friends and groups in two tabs with a search, and adding by ID or by your own link, answering requests, unfriending, blocking. */
export function mountFriends(root: HTMLElement, api: Api, go: (path: string) => void, origin: string): void {
  forgetHold();
  root.classList.add('has-foot');   // the page fills the window, so the foot bar rests at the bottom whatever is loaded
  let user: User | null = null;
  let lists: FriendLists = NONE;
  let blocked: Person[] = [];
  let groups: Conversation[] = [];
  /** When you last talked with each friend (their one-to-one conversation's last message), by Gom ID. */
  let lastTalk = new Map<string, string>();
  let tab: 'friends' | 'groups' = 'friends';
  let query = '';
  /** The friend whose "..." menu (unfriend, block) is open, and where it was opened. */
  let menu: { gomId: string; at: { x: number; y: number } } | null = null;
  let friendId = '';
  let status = '';
  let copied = '';
  let busy = false;
  let error: Failure | null = null;
  /** The group whose menu is open (nothing to do with a friend's), and the group being asked about leaving. */
  let groupMenu: { id: string; at: { x: number; y: number } } | null = null;
  let leaving: Conversation | null = null;
  /** The request whose card is open (a tap on its row), the card the server gave (cover, picture, "Giới thiệu"), and whether "Chặn" is asking first. */
  let request: { from: FriendRequest; card: PersonCard | null; error: Failure | null; asking: boolean } | null = null;
  /** Someone whose request was just accepted here: a notice with a way to write to them. */
  let nowFriends: Person | null = null;
  /** Unfriending and blocking ask first: one tap on the wrong row is easy. */
  let sure: { kind: 'unfriend' | 'block'; person: Person } | null = null;

  const button = (label: string, attr: string, run: () => void, secondary = true): TemplateResult =>
    html`<button class="btn ${secondary ? 'secondary ' : ''}small" type="button" data-action=${attr} @click=${run}>${label}</button>`;
  const who = (p: Person, extra: TemplateResult | typeof nothing = nothing) =>
    html`<div class="t"><b>${p.displayName}</b><small>@${p.gomId}${extra}</small></div>`;

  /** A titled list, or nothing at all when it is empty. */
  const section = (title: string, rows: TemplateResult[]) => rows.length === 0 ? nothing : html`
    <h2 class="section">${title}</h2>
    <ul class="list">${rows}</ul>`;

  const question = (s: NonNullable<typeof sure>) => {
    const name = s.person.displayName;
    const text = s.kind === 'unfriend'
      ? { q: say.common.unfriendQ(name), hint: say.common.unfriendNote, yes: say.common.unfriend }
      : { q: say.common.blockQ(name), hint: say.common.blockNote(name), yes: say.common.block };
    return html`<li class="card" role="group" aria-labelledby="sure-q" data-sure=${s.person.gomId}>
      <p id="sure-q"><b>${text.q}</b></p><p class="hint">${text.hint}</p>
      <button class="btn" type="button" data-confirm-sure @click=${() => { sure = null; void act(() => s.kind === 'unfriend' ? api.unfriend(s.person.gomId) : api.block(s.person.gomId)); }}>${text.yes}</button>
      <button class="btn secondary" type="button" data-cancel-sure @click=${() => { sure = null; update(); }}>${say.common.cancel}</button>
    </li>`;
  };

  /**
   * A finger held on a row for half a second opens its menu, and the browser's own long-press event (`contextmenu`) does too, at about
   * the same time: either may be missing on a given device, and the first wins. A finger that moves is scrolling.
   */
  const HOLD_MS = 500;
  const SLOP_PX = 10;
  let hold: { timer: number; x: number; y: number } | null = null;

  function holdEnd(): void {
    if (hold === null) return;
    clearTimeout(hold.timer);
    hold = null;
  }

  function holdStart(e: PointerEvent, open: () => void): void {
    holdEnd();
    if (e.pointerType !== 'touch') return;
    hold = { timer: window.setTimeout(() => { hold = null; openedByHold(); open(); }, HOLD_MS), x: e.clientX, y: e.clientY };
  }

  function holdMove(e: PointerEvent): void {
    if (hold !== null && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > SLOP_PX) holdEnd();
  }

  function openMenu(gomId: string, at: { x: number; y: number }): void {
    if (menu?.gomId === gomId) return;
    menu = { gomId, at };
    update();
    focusMenu(root.querySelector<HTMLElement>('[data-row-actions]'));
  }

  const friendRow = (p: Person) => html`
    <li class="li person" data-friend=${p.gomId} @contextmenu=${(e: MouseEvent) => { e.preventDefault(); if (hold !== null) openedByHold(); openMenu(p.gomId, menuPoint(e)); }}
      @pointerdown=${(e: PointerEvent) => holdStart(e, () => openMenu(p.gomId, { x: e.clientX, y: e.clientY }))} @pointermove=${holdMove}
      @pointerup=${holdEnd} @pointercancel=${holdEnd} @pointerleave=${holdEnd}>
      <button class="rowmain" type="button" data-action="message" @click=${() => void message(p.gomId)}>${avatar(p.displayName, false, false, p.avatar)}
        <span class="t"><b>${p.displayName}</b><small>@${p.gomId}</small></span></button>
      <button class="ib li-more" type="button" data-more=${p.gomId} aria-label=${say.friends.optionsFor(p.displayName)} aria-haspopup="menu"
        aria-expanded=${menu?.gomId === p.gomId ? 'true' : 'false'}
        @click=${(e: MouseEvent) => openMenu(p.gomId, menuPoint(e))}>${icons.more()}</button>
    </li>
    ${sure?.person.gomId === p.gomId ? question(sure) : nothing}`;

  /** The open friend's menu: write to them, start a group with them, or (asking first, under their row) unfriend or block. */
  const menuOf = () => {
    const p = menu === null ? undefined : lists.friends.find((f) => f.gomId === menu!.gomId);
    if (p === undefined) return nothing;
    const ask = (kind: 'unfriend' | 'block') => () => { menu = null; sure = { kind, person: p }; update(); root.querySelector<HTMLElement>('[data-confirm-sure]')?.focus(); };
    return menuView(say.friends.optionsFor(p.displayName), [
      menuItem('message', icons.send(), say.chat.message, () => { menu = null; void message(p.gomId); }),
      menuItem('group-with', icons.users(), say.chat.groupWith(p.displayName), () => go(`/groups/new?with=${encodeURIComponent(p.gomId)}`)),
      menuItem('unfriend', icons.userMinus(), say.common.unfriend, ask('unfriend')),
      menuItem('block', icons.block(), say.common.block, ask('block'), true)], closeMenu);
  };

  /** Closes the menu without a choice; the focus goes back to the friend's "...". */
  function closeMenu(): void {
    const was = menu?.gomId;
    menu = null;
    update();
    if (was !== undefined) root.querySelector<HTMLElement>(`[data-more="${was}"]`)?.focus();
  }

  const groupRow = (c: Conversation) => html`
    <li class="li person" @contextmenu=${(e: MouseEvent) => { e.preventDefault(); if (hold !== null) openedByHold(); openGroupMenu(c.id, menuPoint(e)); }}
      @pointerdown=${(e: PointerEvent) => holdStart(e, () => openGroupMenu(c.id, { x: e.clientX, y: e.clientY }))} @pointermove=${holdMove}
      @pointerup=${holdEnd} @pointercancel=${holdEnd} @pointerleave=${holdEnd}>
      <a class="rowmain" href="/c/${c.id}" data-group=${c.id}>${avatar(c.title ?? '?', false, false, c.avatar)}
        <span class="t"><b>${c.title ?? '…'}</b><small>${say.common.members(c.memberCount ?? 0)}</small></span></a>
      <button class="ib li-more" type="button" data-more-group=${c.id} aria-label=${say.friends.optionsFor(c.title ?? '')} aria-haspopup="menu"
        aria-expanded=${groupMenu?.id === c.id ? 'true' : 'false'}
        @click=${(e: MouseEvent) => openGroupMenu(c.id, menuPoint(e))}>${icons.more()}</button>
    </li>
    ${leaving?.id === c.id ? leaveQuestion(c) : nothing}`;

  function openGroupMenu(id: string, at: { x: number; y: number }): void {
    if (groupMenu?.id === id) return;
    menu = null;
    groupMenu = { id, at };
    update();
    focusMenu(root.querySelector<HTMLElement>('[data-row-actions]'));
  }

  /** A group's menu in Contacts: write in it, see its card, mute it (until turned back on), or leave it (asking first, under its row). */
  const groupMenuOf = () => {
    const c = groupMenu === null ? undefined : groups.find((g) => g.id === groupMenu!.id);
    if (c === undefined) return nothing;
    const muted = c.muted === true && (c.mutedUntil == null || new Date(c.mutedUntil).getTime() > Date.now());
    return menuView(say.friends.optionsFor(c.title ?? ''), [
      menuItem('open-group', icons.send(), say.chat.message, () => { groupMenu = null; go(`/c/${c.id}`); }),
      menuItem('group-info', icons.info(), say.chat.groupInfo, () => { groupMenu = null; go(`/c/${c.id}?card=1`); }),
      muted ? menuItem('unmute-group', icons.bell(), say.common.unmute, () => { groupMenu = null; void act(() => api.setMute(c.id, false)); })
        : menuItem('mute-group', icons.bellOff(), say.common.mute, () => { groupMenu = null; void act(() => api.setMute(c.id, true)); }),
      menuItem('leave-group', icons.signOut(), say.common.leaveGroup, () => { groupMenu = null; leaving = c; update(); root.querySelector<HTMLElement>('[data-confirm-leave], [data-cancel-leave]')?.focus(); }, true)], closeGroupMenu);
  };

  function closeGroupMenu(): void {
    const was = groupMenu?.id;
    groupMenu = null;
    update();
    if (was !== undefined) root.querySelector<HTMLElement>(`[data-more-group="${was}"]`)?.focus();
  }

  /** Leaving asks first: a leader with others in the group is told to hand over instead, with nothing to confirm. */
  const leaveQuestion = (c: Conversation) => {
    const ask = leaveAsk(c.role, (c.memberCount ?? 0) > 1);
    return html`<li class="card" role="group" aria-labelledby="leave-q" data-leave-ask=${c.id}>
      <p id="leave-q"><b>${ask.handOver ? say.common.leaveGroup : say.chat.leaveQ}</b></p><p class="hint">${ask.note}</p>
      ${ask.handOver ? nothing : html`<button class="btn danger" type="button" data-confirm-leave @click=${() => { leaving = null; void act(() => api.leaveGroup(c.id)); }}>${say.common.leaveGroup}</button>`}
      <button class="btn secondary" type="button" data-cancel-leave @click=${() => { leaving = null; update(); }}>${ask.handOver ? say.common.close : say.chat.stay}</button>
    </li>`;
  };

  async function openRequest(from: FriendRequest): Promise<void> {
    request = { from, card: null, error: null, asking: false };
    update();
    const result = await api.person(from.id);
    if (request === null || request.from.id !== from.id) return;
    if (result.ok) request.card = result.data; else request.error = result;
    update();
  }

  /** Answers the open request (accept, decline or block), then closes its card and loads the lists again. */
  async function answer(run: () => Promise<{ ok: true } | Failure>, accepted: Person | null = null): Promise<void> {
    const result = await run();
    if (!result.ok) { if (request !== null) request.error = result; update(); return; }
    request = null;
    error = null;
    nowFriends = accepted;
    if (accepted !== null) window.setTimeout(() => { if (nowFriends === accepted) { nowFriends = null; update(); } }, NOW_FRIENDS_MS);
    await reload();
  }

  /** Someone who asked, as Gom's own person card shows them, with the three answers. Nothing is sent until one is chosen. */
  const requestCard = () => {
    if (request === null) return nothing;
    const k = request;
    const p = k.from;
    const c = k.card;
    const name = p.displayName;
    const close = () => dismissDialog(root.querySelector('[data-request-card]'), () => { request = null; update(); });
    return html`
      <dialog class="pcard request" aria-labelledby="request-name" data-request-card @close=${close} @click=${outside(close)}
        @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
        <div class="pcard-head pf-head"><b>${say.friends.requestTitle}</b><button class="ib" type="button" data-close-request aria-label=${say.common.close} @click=${close}>${icons.close()}</button></div>
        ${coverStrip(c?.cover)}
        <div class="pf-who">${avatar(name, false, true, c?.avatar ?? p.avatar, true)}
          <div class="pf-name"><h2 id="request-name">${name}</h2><small>@${p.gomId}</small></div></div>
        ${k.error === null ? nothing : errorBox(k.error)}
        ${c === null ? nothing : html`<p class="hint request-note" data-request-how>${c.commonGroups.length > 0 ? say.friends.foundInGroup : say.friends.foundByGomId} · ${formatTime(p.createdAt)}</p>`}
        ${c?.about ? html`<h3>${say.common.about}</h3><p class="pf-about" data-request-about>${c.about}</p>` : nothing}
        <p class="hint request-note">${say.friends.acceptNote(name)}</p>
        ${k.asking ? html`
          <div class="ask" role="group" aria-labelledby="request-q" data-request-ask>
            <p id="request-q"><b>${say.common.blockQ(name)}</b><br><span class="hint">${say.common.blockNote(name)}</span></p>
            <button class="btn small" type="button" data-request-block-yes @click=${() => void answer(() => api.block(p.gomId))}>${say.common.block}</button>
            <button class="btn secondary small" type="button" data-request-block-no @click=${() => { k.asking = false; update(); }}>${say.common.no}</button>
          </div>` : html`
          <div class="pcard-actions">
            <button class="btn small" type="button" data-action="accept" @click=${() => void answer(() => api.acceptFriend(p.gomId), p)}>${say.friends.accept}</button>
            <button class="btn secondary small" type="button" data-action="decline" @click=${() => void answer(() => api.withdrawFriend(p.gomId))}>${say.friends.decline}</button>
            <button class="btn secondary small danger-text" type="button" data-action="block" @click=${() => { k.asking = true; update(); }}>${say.common.block}</button>
          </div>`}
      </dialog>`;
  };

  const tabs = () => {
    const mine = lists.friends.length;
    const tabButton = (id: 'friends' | 'groups', label: string, count: number) => html`
      <button class="tab" type="button" role="tab" id=${`tab-${id}`} data-tab=${id} aria-selected=${tab === id ? 'true' : 'false'}
        @click=${() => { tab = id; menu = null; groupMenu = null; leaving = null; update(); }}>${label} <span class="count">${count}</span></button>`;
    return html`<div class="tabs" role="tablist" aria-label=${say.common.contacts}>${tabButton('friends', say.friends.friendsTab, mine)}${tabButton('groups', say.friends.groupsTab, groups.length)}</div>`;
  };

  /** A name's letter for the A to Z headings: no accents, no capitals, and "Đ" is its own letter's cousin D. Anything else goes under "#". */
  const letterOf = (name: string): string => { const f = fold(name).charAt(0).toUpperCase(); return /[A-Z]/.test(f) ? f : '#'; };

  const byName = (a: string, b: string) => fold(a).localeCompare(fold(b), 'vi');

  /** Friends A to Z, under a heading for each first letter. */
  const friendList = (rows: Person[]) => {
    const sorted = [...rows].sort((a, b) => byName(a.displayName, b.displayName));
    const letters = [...new Set(sorted.map((p) => letterOf(p.displayName)))].sort((a, b) => a === '#' ? 1 : b === '#' ? -1 : a.localeCompare(b));
    return html`${letters.map((l) => html`<h3 class="letter" data-letter=${l}>${l}</h3>
      <ul class="list">${sorted.filter((p) => letterOf(p.displayName) === l).map(friendRow)}</ul>`)}`;
  };

  /** The few talked with last, newest first; only those with a message (a friend never written to has no "last"). */
  const recentOf = <T,>(rows: T[], when: (row: T) => string): T[] =>
    rows.filter((r) => when(r) !== '').sort((a, b) => when(b).localeCompare(when(a))).slice(0, RECENT);

  /**
   * Friends or groups: "Gần đây", the five talked with last, then "Tất cả", everyone A to Z. With five or fewer there is no
   * "Gần đây" (it would repeat the list), and a search shows only what matches, A to Z.
   */
  const listing = () => {
    const friendsTab = tab === 'friends';
    const searching = query.trim() !== '';
    const total = friendsTab ? lists.friends.length : groups.length;
    const empty = total === 0 ? (friendsTab ? say.friends.noFriends : say.friends.noGroups) : say.friends.noMatch;
    const friends = lists.friends.filter((p) => matches(`${p.displayName} ${p.gomId}`, query));
    const groupRows = groups.filter((c) => matches(c.title ?? '', query)).sort((a, b) => byName(a.title ?? '', b.title ?? ''));
    const count = friendsTab ? friends.length : groupRows.length;
    const recent = searching || total <= RECENT ? [] : friendsTab
      ? recentOf(lists.friends, (p) => lastTalk.get(p.gomId) ?? '')
      : recentOf(groups, (c) => c.lastMessage?.createdAt ?? '');
    const all = friendsTab ? friendList(friends) : html`<ul class="list">${groupRows.map(groupRow)}</ul>`;
    return html`
      <div role="tabpanel" aria-labelledby=${`tab-${tab}`}>
        ${count === 0 ? html`<p class="hint" data-empty>${empty}</p>` : recent.length === 0 ? all : html`
          <h2 class="section" data-recent>${say.common.recent}</h2>
          <ul class="list">${friendsTab ? (recent as Person[]).map(friendRow) : (recent as Conversation[]).map(groupRow)}</ul>
          <h2 class="section" data-all>${say.friends.allCount(total)}</h2>
          ${all}`}
        ${friendsTab ? nothing : html`<a class="btn" href="/groups/new" data-new-group>${say.friends.newGroup}</a>`}
      </div>`;
  };

  const view = () => html`
    ${appBar({ title: say.friends.title })}
    <div class="page">
      ${errorBox(error)}
      ${user === null ? nothing : html`
        <details class="addbox" data-addbox>
          <summary class="btn secondary">${icons.users()}<span>${say.friends.addFriend}</span></summary>
          <form class="card" data-add @submit=${onAdd}>
            <label for="friend-id">${say.friends.byGomId}</label>
            <div class="input"><span class="prefix" aria-hidden="true">@</span>
              <input id="friend-id" name="friendId" type="text" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"
                enterkeyhint="send" .value=${friendId} @input=${(e: Event) => { friendId = (e.target as HTMLInputElement).value; }}></div>
            <button class="btn" type="submit" ?disabled=${busy}>${say.friends.sendRequest}</button>
            <p class="hint" role="status" data-add-status>${status}</p>
          </form>
          <div class="card">
            <label for="my-link">${say.friends.myLink}</label>
            <div class="input"><input id="my-link" data-mylink readonly type="text" .value=${origin + '/add/' + user.gomId}>
              <button class="ib" type="button" data-copy aria-label=${say.friends.copyLink} @click=${copyLink}>${icons.copy()}</button></div>
            <p class="hint">${say.friends.myLinkNote}</p>
            <p class="hint" role="status" data-copy-status>${copied}</p>
          </div>
        </details>

        ${section(say.friends.incoming, lists.incoming.map((p) => html`
          <li class="li person" data-incoming=${p.gomId}>
            <button class="rowmain" type="button" data-action="open-request" @click=${() => void openRequest(p)}>${avatar(p.displayName, false, false, p.avatar)}
              <span class="t"><b>${p.displayName}</b><small>@${p.gomId} · ${formatTime(p.createdAt)}</small></span></button></li>`))}

        ${section(say.friends.outgoing, lists.outgoing.map((p) => html`
          <li class="li" data-outgoing=${p.gomId}>${who(p, html` · ${formatTime(p.createdAt)}`)}
            ${button(say.friends.withdraw, 'cancel', () => act(() => api.withdrawFriend(p.gomId)))}</li>`))}

        ${tabs()}
        <div class="searchfield input">${icons.search()}
          <input type="search" name="find" aria-label=${tab === 'friends' ? say.friends.findFriends : say.friends.findGroups} placeholder=${tab === 'friends' ? say.friends.findFriends : say.friends.findGroups}
            autocomplete="off" maxlength=${limits().nameChars} .value=${query} @input=${(e: Event) => { query = (e.target as HTMLInputElement).value; update(); }}></div>
        ${keyed(tab, listing())}

        ${tab === 'friends' ? section(say.friends.blocked, blocked.map((p) => html`
          <li class="li" data-blocked=${p.gomId}>${who(p)}
            ${button(say.friends.unblock, 'unblock', () => act(() => api.unblock(p.gomId)))}</li>`)) : nothing}`}
    </div>
    ${tabBar('contacts')}
    ${menuOf()}${groupMenuOf()}${requestCard()}
    ${nowFriends === null ? nothing : html`
      <div class="toast" role="status" data-now-friends><span>${say.friends.nowFriends(nowFriends.displayName)}</span>
        <button class="btn small" type="button" data-message-now @click=${() => void message(nowFriends!.gomId)}>${say.chat.message}</button></div>`}`;
  const update = () => {
    render(view(), root);
    placeMenu(root.querySelector<HTMLElement>('[data-row-actions]'), (menu ?? groupMenu)?.at);
    // The request card is drawn once, then opened as a modal one (the rest of the page cannot be reached; Escape closes it).
    const card = root.querySelector<HTMLDialogElement>('dialog[data-request-card]');
    if (card !== null && !card.open) { if (typeof card.showModal === 'function') card.showModal(); else card.setAttribute('open', ''); }
  };

  async function reload(): Promise<void> {
    const [f, b, g] = await Promise.all([api.friends(), api.blocks(), api.conversations()]);
    if (f.ok) lists = f.data; else error = f;
    if (b.ok) blocked = b.data; else error = b;
    if (g.ok) {
      groups = g.data.filter((c) => c.kind === 'group');
      lastTalk = new Map(g.data.flatMap((c) => c.kind === 'direct' && c.peer?.gomId && c.lastMessage ? [[c.peer.gomId, c.lastMessage.createdAt] as const] : []));
    } else error = g;
    update();
  }

  async function act(run: () => Promise<{ ok: true } | Failure>): Promise<void> {
    const result = await run();
    if (!result.ok) { error = result; update(); return; }
    error = null; status = '';
    await reload();
  }

  async function message(gomId: string): Promise<void> {
    const result = await api.openDirect(gomId);
    if (!result.ok) { error = result; update(); return; }
    go(`/c/${result.data.id}`);
  }

  async function onAdd(event: Event): Promise<void> {
    event.preventDefault();
    const id = friendId.trim();
    if (busy || id === '') return;
    busy = true; error = null; status = ''; update();
    const result = await api.askFriend(id);
    busy = false;
    if (!result.ok) { error = result; update(); return; }
    status = result.data.status === 'friends' ? say.friends.alreadyFriends(id.toLowerCase()) : say.friends.requestSentTo(id.toLowerCase());
    friendId = '';
    await reload();
  }

  async function copyLink(): Promise<void> {
    if (user === null) return;
    try { await navigator.clipboard.writeText(origin + '/add/' + user.gomId); copied = say.friends.copied; } catch { copied = say.friends.copyFailed; }
    update();
  }

  update();
  void api.me().then(async (result) => {
    if (!result.ok) {
      if (result.error === 'unauthorized') go('/sign-in'); else { error = result; update(); }
      return;
    }
    user = result.data;
    await reload();
  });
}
