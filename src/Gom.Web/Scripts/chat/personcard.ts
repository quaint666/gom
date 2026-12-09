import { html, nothing, type TemplateResult } from 'lit-html';
import type { Failure, PersonCard } from '../api.js';
import * as icons from '../icons.js';
import { dismissDialog } from '../motion.js';
import { say } from '../say.js';
import { coverStrip, coverUrl, errorBox, outside, viewable, viewedAvatarUrl } from '../ui.js';
import type { Page } from './page.js';

/** What a person's card needs from the page around it. */
export interface PersonCardContext {
  avatar(name: string, picture?: string | null, size?: '' | 'sm' | 'xl', large?: boolean): TemplateResult;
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
  const { root, api, update } = page;
  /**
   * Someone's card, opened from a member of a group, a sender's name or a 1:1 conversation's header. `asking` is the question
   * before unfriending or blocking.
   */
  let card: { userId: string; data: PersonCard | null; error: Failure | null; asking: 'unfriend' | 'block' | null; busy: boolean } | null = null;

  /** What each card said last: the "N nhóm chung" under a 1:1 conversation's name comes from here. */
  const cards = new Map<string, PersonCard>();

  /** Someone's card: who they are to you, what you can do, and the groups you are both in. */
  const cardView = () => {
    if (card === null) return nothing;
    const k = card;
    const p = k.data;
    const name = p?.displayName ?? '';
    // A friend request to someone who is not a friend goes through a group you are both in (an id alone is no way to find people).
    const via = p?.commonGroups[0]?.id ?? null;
    const close = () => dismissDialog(root.querySelector('[data-person-card]'), () => { card = null; update(); });
    return html`
      <dialog class="pcard" aria-labelledby="pcard-name" data-person-card data-modal @close=${close} @click=${outside(close)}
        @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
        <div class="pcard-head pf-head"><b>${say.chat.accountInfo}</b><button class="ib" type="button" data-close-card aria-label=${say.common.close} @click=${close}>${icons.close()}</button></div>
        ${p === null ? (k.error === null ? html`<p class="hint" role="status">${say.common.loading}</p>` : errorBox(k.error)) : html`
          ${p.cover ? viewable('card-cover', say.chat.viewCover, coverUrl(p.cover), name, coverStrip(p.cover), true) : coverStrip(null)}
          <div class="pf-who">
            ${p.avatar ? viewable('card-picture', say.chat.viewAvatar, viewedAvatarUrl(p.avatar), name, chat.avatar(name, p.avatar, 'xl', true)) : chat.avatar(name, null, 'xl')}
            <div class="pf-name"><h2 id="pcard-name">${name}</h2>${p.gomId === null ? nothing : html`<small>@${p.gomId}</small>`}</div>
          </div>
          ${k.error === null ? nothing : errorBox(k.error)}
          ${p.deleted ? html`<p class="hint" data-card-deleted>${say.common.accountDeleted}</p>` : k.asking !== null ? html`
            <div class="ask" role="group" aria-labelledby="card-q" data-card-ask>
              <p id="card-q"><b>${k.asking === 'unfriend' ? say.common.unfriendQ(name) : say.common.blockQ(name)}</b><br>
                <span class="hint">${k.asking === 'unfriend' ? say.common.unfriendNote
                  : say.common.blockNote(name)}</span></p>
              <button class="btn small" type="button" data-card-yes ?disabled=${k.busy} @click=${() => void cardAction(k.asking === 'unfriend' ? () => api.unfriend(p.gomId!) : () => api.block(p.gomId!))}>${k.asking === 'unfriend' ? say.common.unfriend : say.common.block}</button>
              <button class="btn secondary small" type="button" data-card-no @click=${() => { k.asking = null; update(); }}>${say.common.no}</button>
            </div>` : html`
            <div class="pcard-actions">
              ${p.friend === 'friends' && p.gomId !== null ? html`<button class="btn small" type="button" data-card-message ?disabled=${k.busy} @click=${() => void messageFrom(p.gomId!)}>${say.chat.message}</button>` : nothing}
              ${p.friend === 'sent' ? html`<span class="tag" data-card-sent>${say.common.requestSent}</span>` : nothing}
              ${(p.friend === 'none' || p.friend === 'received') && via !== null ? html`<button class="btn small" type="button" data-card-befriend ?disabled=${k.busy}
                @click=${() => void cardAction(() => api.askMember(via, p.id))}>${p.friend === 'received' ? say.common.acceptFriend : say.common.befriend}</button>` : nothing}
              ${p.friend === 'friends' && p.gomId !== null ? html`
                <button class="btn secondary small" type="button" data-card-unfriend @click=${() => { k.asking = 'unfriend'; update(); }}>${say.common.unfriend}</button>
                <button class="btn secondary small danger-text" type="button" data-card-block @click=${() => { k.asking = 'block'; update(); }}>${say.common.block}</button>` : nothing}
            </div>`}
          ${p.about ? html`<h3>${say.common.about}</h3><p class="pf-about" data-card-about>${p.about}</p>` : nothing}
          ${p.commonGroups.length === 0 ? nothing : html`
            <h3>${say.chat.commonGroups(p.commonGroups.length)}</h3>
            <ul class="info-list" data-card-groups>${p.commonGroups.map((g) => html`<li>
              <button class="info-person" type="button" data-card-group=${g.id} @click=${() => { card = null; chat.open(g.id); }}>
                ${chat.avatar(g.title ?? '?')}<span>${g.title ?? '…'}</span><small>${say.common.members(g.memberCount)}</small></button></li>`)}</ul>`}`}
      </dialog>`;
  };

  /** Opens the card of this person, showing what was fetched before while it asks again. */
  function openCard(userId: string): void {
    chat.closeMenu();
    card = { userId, data: cards.get(userId) ?? null, error: null, asking: null, busy: false };
    update();
    void loadCard(userId);
  }

  /** Fetches a card, keeps it for the 1:1 header, and shows it if that card is still the one open. Quietly does nothing more on a failure when no card is open. */
  async function loadCard(userId: string): Promise<void> {
    const result = await api.person(userId);
    if (result.ok) {
      cards.set(userId, result.data);
      if (card?.userId === userId) { card.data = result.data; card.error = null; }
    } else if (result.error === 'unauthorized') { chat.signIn(); return; }
    else if (card?.userId === userId) card.error = result;
    update();
  }

  /** A friend request, unfriending or blocking from the card: then the card, the group's members and the list are asked again. */
  async function cardAction(call: () => Promise<{ ok: true } | Failure>): Promise<void> {
    const k = card;
    if (k === null || k.busy) return;
    k.busy = true;
    update();
    const result = await call();
    k.busy = false;
    k.asking = null;
    if (!result.ok) {
      if (result.error === 'unauthorized') { chat.signIn(); return; }
      k.error = result;
      update();
      return;
    }
    k.error = null;
    chat.peopleChanged();
    await loadCard(k.userId);
  }

  /** "Nhắn tin" on a friend's card: their 1:1 conversation, made if it is not there yet. */
  async function messageFrom(gomId: string): Promise<void> {
    const k = card;
    if (k === null) return;
    k.busy = true;
    update();
    const result = await api.openDirect(gomId);
    k.busy = false;
    if (!result.ok) {
      if (result.error === 'unauthorized') { chat.signIn(); return; }
      k.error = result;
      update();
      return;
    }
    card = null;
    await chat.openNew(result.data.id);
  }

  return {
    open: openCard,
    /** Opens the card on the question before blocking. */
    askBlock(userId: string): void { openCard(userId); card!.asking = 'block'; update(); },
    view: cardView,
    load: loadCard,
    /** Whether this person's card has been fetched. */
    has: (userId: string): boolean => cards.has(userId),
    known: (userId: string): PersonCard | undefined => cards.get(userId),
  };
}
