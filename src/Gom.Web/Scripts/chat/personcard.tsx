import type { Failure, PersonCard } from '../api.js';
import * as icons from '../view/icons.js';
import { Avatar, CoverStrip, ErrorBox, Viewable } from '../view/ui.js';
import { dismissDialog } from '../motion.js';
import { say } from '../say.js';
import { coverUrl, outside, viewedAvatarUrl } from '../ui.js';
import type { Page } from './page.js';

/** What a person's card needs from the page around it. */
export interface PersonCardContext {
  open(conversation: string): void;
  /** Opens a conversation that the list may not have yet. */
  openNew(conversation: string): Promise<void>;
  /** A message's menu open over the thread closes. */
  closeMenu(): void;
  /** Who is a friend changed: members and the list are asked for again. */
  peopleChanged(): void;
  signIn(): void;
}

/** Someone's card: who they are to you, what you can do, and the groups you are both in. */
export function createPersonCard(page: Page, chat: PersonCardContext) {
  const { root, api } = page;
  /**
   * Someone's card, opened from a member of a group, a sender's name or a 1:1 conversation's header. `asking` is the question
   * before unfriending or blocking.
   */
  const card$ = page.held<{ userId: string; data: PersonCard | null; error: Failure | null; asking: 'unfriend' | 'block' | null; busy: boolean } | null>(null);

  /** What each card said last: the "N nhóm chung" under a 1:1 conversation's name comes from here. */
  const cards = page.held.map<string, PersonCard>();

  /** Someone's card: who they are to you, what you can do, and the groups you are both in. */
  const cardBody = () => {
    if (card$.value === null) return null;
    const k = card$.value;
    const p = k.data;
    const name = p?.displayName ?? '';
    // A friend request to someone who is not a friend goes through a group you are both in (an id alone is no way to find people).
    const via = p?.commonGroups[0]?.id ?? null;
    const close = () => dismissDialog(root.querySelector('[data-person-card]'), () => { card$.value = null; });
    return (
      <dialog class="pcard" aria-labelledby="pcard-name" data-person-card="" data-modal="" onClose={close} onClick={outside(close)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
        <div class="pcard-head pf-head"><b>{say.chat.accountInfo}</b><button class="ib" type="button" data-close-card="" aria-label={say.common.close} onClick={close}>{icons.close()}</button></div>
        {p === null ? (k.error === null ? <p class="hint" role="status">{say.common.loading}</p> : <ErrorBox failure={k.error} />) : (
          <>
            {p.cover ? <Viewable mark="card-cover" label={say.chat.viewCover} src={coverUrl(p.cover)} name={name} wide><CoverStrip cover={p.cover} /></Viewable> : <CoverStrip />}
            <div class="pf-who">
              {p.avatar ? <Viewable mark="card-picture" label={say.chat.viewAvatar} src={viewedAvatarUrl(p.avatar)} name={name}><Avatar name={name} picture={p.avatar} big large /></Viewable> : <Avatar name={name} big />}
              <div class="pf-name"><h2 id="pcard-name">{name}</h2>{p.gomId === null ? null : <small>@{p.gomId}</small>}</div>
            </div>
            {k.error === null ? null : <ErrorBox failure={k.error} />}
            {p.deleted ? <p class="hint" data-card-deleted="">{say.common.accountDeleted}</p> : k.asking !== null && !(k.asking === 'block' && p.blocked) ? (
              <div class="ask" role="group" aria-labelledby="card-q" data-card-ask="">
                <p id="card-q"><b>{k.asking === 'unfriend' ? say.common.unfriendQ(name) : say.common.blockQ(name)}</b><br />
                  <span class="hint">{k.asking === 'unfriend' ? say.common.unfriendNote : say.common.blockNote(name, p.friend === 'friends')}</span></p>
                <button class="btn small" type="button" data-card-yes="" disabled={k.busy} onClick={() => void cardAction(k.asking === 'unfriend' ? () => api.unfriend(p.gomId!) : () => block(p))}>{k.asking === 'unfriend' ? say.common.unfriend : say.common.block}</button>
                <button class="btn secondary small" type="button" data-card-no="" onClick={() => { k.asking = null; }}>{say.common.no}</button>
              </div>
            ) : (
              <div class="pcard-actions">
                {p.blocked ? <button class="btn secondary small" type="button" data-card-unblock="" disabled={k.busy} onClick={() => void cardAction(() => api.unblock(p.id))}>{say.friends.unblock}</button> : null}
                {p.friend === 'friends' && p.gomId !== null ? <button class="btn small" type="button" data-card-message="" disabled={k.busy} onClick={() => void messageFrom(p.gomId!)}>{say.chat.message}</button> : null}
                {p.friend === 'sent' ? <span class="tag" data-card-sent="">{say.common.requestSent}</span> : null}
                {!p.blocked && (p.friend === 'none' || p.friend === 'received') && via !== null ? <button class="btn small" type="button" data-card-befriend="" disabled={k.busy}
                  onClick={() => void cardAction(() => api.askMember(via, p.id))}>{p.friend === 'received' ? say.common.acceptFriend : say.common.befriend}</button> : null}
                {p.friend === 'friends' && p.gomId !== null ? (
                  <>
                    <button class="btn secondary small" type="button" data-card-unfriend="" onClick={() => { k.asking = 'unfriend'; }}>{say.common.unfriend}</button>
                  </>) : null}
                {p.blocked ? null : <button class="btn secondary small danger-text" type="button" data-card-block="" onClick={() => { k.asking = 'block'; }}>{say.common.block}</button>}
              </div>)}
            {p.about ? <><h3>{say.common.about}</h3><p class="pf-about" data-card-about="">{p.about}</p></> : null}
            {p.commonGroups.length === 0 ? null : (
              <>
                <h3>{say.chat.commonGroups(p.commonGroups.length)}</h3>
                <ul class="info-list" data-card-groups="">{p.commonGroups.map((g) => <li key={g.id}>
                  <button class="info-person" type="button" data-card-group={g.id} onClick={() => { card$.value = null; chat.open(g.id); }}>
                    <Avatar name={g.title ?? '?'} /><span>{g.title ?? '…'}</span><small>{say.common.members(g.memberCount)}</small></button></li>)}</ul>
              </>)}
            {page.deps.report === undefined || p.deleted ? null : <button class="btn secondary" type="button" data-card-report=""
              onClick={() => { card$.value = null; page.deps.report!({ name: p.displayName, userId: p.id, canBlock: p.friend === 'friends' }); }}>{icons.alert()}<span>{say.common.report}</span></button>}
          </>)}
      </dialog>
    );
  };
  const cardView = () => card$.value === null ? null : cardBody();

  /** Opens the card of this person, showing what was fetched before while it asks again. */
  function openCard(userId: string): void {
    chat.closeMenu();
    card$.value = { userId, data: cards.get(userId) ?? null, error: null, asking: null, busy: false };
    void loadCard(userId);
  }

  /** Fetches a card, keeps it for the 1:1 header, and shows it if that card is still the one open. Quietly does nothing more on a failure when no card is open. */
  async function loadCard(userId: string): Promise<void> {
    const result = await api.person(userId);
    if (result.ok) {
      cards.set(userId, result.data);
      if (card$.value?.userId === userId) { card$.value.data = result.data; card$.value.error = null; }
    } else if (result.error === 'unauthorized') { chat.signIn(); return; }
    else if (card$.value?.userId === userId) card$.value.error = result;
  }

  /** By their Gom ID where you may see it (a friend, or someone asking to be one); else by the id of someone you share a chat with. */
  const block = (p: PersonCard) => p.gomId !== null ? api.block(p.gomId) : api.blockById(p.id);

  /** A friend request, unfriending or blocking from the card: then the card, the group's members and the list are asked again. */
  async function cardAction(call: () => Promise<{ ok: true } | Failure>): Promise<void> {
    const k = card$.value;
    if (k === null || k.busy) return;
    k.busy = true;
    const result = await call();
    k.busy = false;
    k.asking = null;
    if (!result.ok) {
      if (result.error === 'unauthorized') { chat.signIn(); return; }
      k.error = result;
      return;
    }
    k.error = null;
    chat.peopleChanged();
    await loadCard(k.userId);
  }

  /** "Nhắn tin" on a friend's card: their 1:1 conversation, made if it is not there yet. */
  async function messageFrom(gomId: string): Promise<void> {
    const k = card$.value;
    if (k === null) return;
    k.busy = true;
    const result = await api.openDirect(gomId);
    k.busy = false;
    if (!result.ok) {
      if (result.error === 'unauthorized') { chat.signIn(); return; }
      k.error = result;
      return;
    }
    card$.value = null;
    await chat.openNew(result.data.id);
  }

  return {
    open: openCard,
    /** Opens the card on the question before blocking. */
    askBlock(userId: string): void { openCard(userId); card$.value!.asking = 'block'; },
    view: cardView,
    load: loadCard,
    /** Whether this person's card has been fetched. */
    has: (userId: string): boolean => cards.has(userId),
    known: (userId: string): PersonCard | undefined => cards.get(userId),
  };
}
