import { html, nothing, render } from 'lit-html';
import type { Api, ContactMessage, CustomPack, Failure, Invite, Issued, JoinRequest, Member } from '../api.js';
import * as icons from '../icons.js';
import { matches } from '../search.js';
import { errorBox, formatTime, question, segmented, showQuestions } from '../ui.js';
import { limits } from '../limits.js';
import { menuItem, menuPoint, menuView, placeMenu } from '../menu.js';
import { say } from '../say.js';
import { stickerUrl } from '../stickers.js';

/**
 * The owner's parts of Settings, each a page of its own at /settings/{code} (H: one long page made the lists hard to read and easy to
 * press wrong). Storage is the sixth (storage.ts). Pages.cs and settings.ts list the same codes.
 */
export const OWNER_PARTS = ['invites', 'requests', 'members', 'stickers', 'contact'] as const;
export type OwnerPart = typeof OWNER_PARTS[number];

/** What the Settings menu says under each owner part, asked for when it is drawn and again after a change. */
export interface OwnerCounts { activeInvites: number; waiting: number; signUpOpen: boolean; members: number; packs: number; contacts: number }

export async function ownerCounts(api: Api): Promise<OwnerCounts | null> {
  const [i, r, m, p, c] = await Promise.all([api.invites(), api.signUpRequests(), api.members(), api.stickerPacks(), api.contactMessages()]);
  if (!i.ok || !r.ok || !m.ok || !p.ok || !c.ok) return null;
  return {
    activeInvites: i.data.filter((x) => x.status === 'active').length,
    waiting: r.data.requests.filter((x) => !x.refused).length, signUpOpen: r.data.open,
    members: m.data.filter((x) => !x.deleted).length, packs: p.data.length, contacts: c.data.messages.length,
  };
}

const STATUS: Record<Invite['status'], string> = { active: say.owner.active, full: say.owner.full, revoked: say.owner.revoked, expired: say.owner.expired };

/** What the owner may choose for a new link: how long it works, and how many people it lets in (0 is any number). */
const DAYS = [1, 7, 30] as const;
const USES = [1, 10, 0] as const;

/**
 * One owner part: make invites, answer requests to join, see members (a reset link, lock), sticker packs, or the contact form's
 * messages. `changed` is told after anything that changes a count in the Settings menu.
 */
export function mountOwner(root: HTMLElement, api: Api, go: (path: string) => void, origin: string, part: OwnerPart, changed: () => void = () => {}): void {
  let invites: Invite[] = [];
  let members: Member[] = [];
  let link: { url: string; note: string } | null = null;
  let copied = '';
  let error: Failure | null = null;
  let query = '';
  /** Members: everyone, or only the locked ones. */
  let only: 'all' | 'locked' = 'all';
  let days: number = limits().inviteDefaultDays;
  let uses: number = limits().inviteDefaultUses;
  /** The owner's groups that new people can be put in (they lead it or are a deputy), and the one chosen for a link or for approving. */
  let groups: { id: string; title: string }[] = [];
  let group = '';
  let approveInto = '';
  /** Asking to join: whether it is open, and who asked (waiting first, then refused). */
  let signUpOpen = false;
  let requests: JoinRequest[] = [];
  /** The request being refused: asked first, so a refusal is never one stray tap. */
  let refusing: string | null = null;
  /** Messages from the privacy page's form, newest first. */
  let contacts: ContactMessage[] = [];
  /** The open "..." menu: whose row, and where it was opened (none on a phone, where it is a sheet). */
  let menu: { kind: 'member' | 'invite'; id: string; at: { x: number; y: number } } | null = null;
  /** Sticker packs made here: the packs, the name of a new one, the pack being deleted (asked first), and what went wrong. */
  let packs: CustomPack[] = [];
  let packName = '';
  let deletingPack: string | null = null;
  let packError: Failure | null = null;
  let packBusy = false;
  /**
   * Where each pack shows, as being chosen (saved with its own button): the people who have it wherever they talk, and the owner's
   * chats where everyone has it; who and which chats there are to choose from; what was typed to find a person; the pack just saved.
   */
  type Where = { everywhere: boolean; chats: string[]; people: string[] };
  let where: Record<string, Where> = {};
  let chats: { id: string; title: string }[] = [];
  let people: { gomId: string; name: string }[] = [];
  let peopleQuery: Record<string, string> = {};
  let whereSaved: string | null = null;
  /** The packs opened (each is folded away until asked for, so many packs are a short list). */
  const openPacks = new Set<string>();

  /** Sticker packs (H): make one, add pictures to it, take one out, or delete a pack. Stickers already sent still show. */
  const packsView = () => html`
    <p class="hint">${say.owner.stickersNote}</p>
    ${errorBox(packError)}
    <form class="card" data-new-pack @submit=${(e: Event) => { e.preventDefault(); void createPack(); }}>
      <label for="pack-name">${say.owner.packName}</label>
      <div class="input"><input id="pack-name" name="pack-name" type="text" maxlength=${limits().stickerPackChars} autocomplete="off" required .value=${packName}
        @input=${(e: Event) => { packName = (e.target as HTMLInputElement).value; }}></div>
      <button class="btn" type="submit" ?disabled=${packBusy}>${say.owner.makePack}</button>
    </form>
    ${packs.map((p) => {
      const w = where[p.id] ?? { everywhere: true, chats: [], people: [] };
      const open = openPacks.has(p.id);
      return html`
      <details class="card pack" data-pack=${p.id} ?open=${open} @toggle=${(e: Event) => { const d = (e.target as HTMLDetailsElement); if (d.open) openPacks.add(p.id); else openPacks.delete(p.id); }}>
        <summary class="pack-head"><span class="t"><b>${p.name}</b><small>${say.owner.stickerCount(p.stickers.length)}</small></span>
          <span class="tag" data-pack-scope>${w.everywhere ? say.owner.scopeEveryoneShort : say.owner.scopeChosenCount(w.people.length + w.chats.length)}</span>${icons.chevron()}</summary>
        ${p.stickers.length === 0 ? nothing : html`<div class="stk-grid">${p.stickers.map((s) => html`
          <div class="stk-own" data-pack-sticker=${s.id}><img src=${stickerUrl(s.code)} alt="" width="44" height="44" loading="lazy" draggable="false">
            <button class="ib tray-x" type="button" aria-label=${say.owner.removeSticker} data-remove-sticker @click=${() => void removeSticker(s.id)}>${icons.close()}</button></div>`)}</div>`}
        ${whereView(p.id)}
        <div class="pack-actions">
          <label class="btn secondary small ${packBusy ? 'busy' : ''}" data-add-stickers>${icons.image()} ${say.owner.addStickers}
            <input class="file-input" type="file" accept="image/png,image/webp,image/jpeg,image/gif" multiple ?disabled=${packBusy}
              @change=${(e: Event) => { const input = e.target as HTMLInputElement; void addStickers(p.id, [...(input.files ?? [])]); input.value = ''; }}></label>
          ${deletingPack === p.id ? nothing : html`<button class="btn small danger" type="button" data-delete-pack @click=${() => { deletingPack = p.id; update(); }}>${say.owner.deletePack}</button>`}
        </div>
        ${deletingPack === p.id ? html`
          <div class="ask" role="group" data-delete-pack-ask><p>${say.owner.deletePackAsk(p.name)}</p>
            <button class="btn small danger" type="button" data-delete-pack-yes @click=${() => void deletePack(p.id)}>${say.owner.deletePack}</button>
            <button class="btn secondary small" type="button" data-delete-pack-no @click=${() => { deletingPack = null; update(); }}>${say.common.no}</button></div>` : nothing}
      </details>`; })}`;

  /**
   * Who has the pack: everyone, or only the people and chats chosen (the owner's own chats: they cannot see others), saved with its button.
   * One search finds both people and chats; what is chosen shows as chips that come off with a tap. A person chosen has the pack in every
   * chat they are in, even one between two others; a chat chosen gives it to everyone in it.
   */
  const whereView = (pack: string) => {
    const w = where[pack] ?? { everywhere: true, chats: [], people: [] };
    const set = (next: Where) => { where = { ...where, [pack]: next }; whereSaved = null; update(); };
    const query = peopleQuery[pack] ?? '';
    const searching = query.trim() !== '';
    const pickedPeople = people.filter((p) => w.people.includes(p.gomId));
    const pickedChats = chats.filter((c) => w.chats.includes(c.id));
    const results = [
      ...people.filter((p) => !w.people.includes(p.gomId) && (!searching || matches(`${p.name} ${p.gomId}`, query))).map((p) => ({ kind: 'person' as const, id: p.gomId, name: p.name, small: `@${p.gomId}` })),
      ...chats.filter((c) => !w.chats.includes(c.id) && (!searching || matches(c.title, query))).map((c) => ({ kind: 'chat' as const, id: c.id, name: c.title, small: '' })),
    ].slice(0, searching ? 12 : 6);
    const chip = (kind: 'person' | 'chat', id: string, name: string) => html`
      <button class="chip" type="button" data-where-chip=${`${kind}:${id}`} aria-label=${say.owner.removeChosen(name)}
        @click=${() => set(kind === 'person' ? { ...w, people: w.people.filter((x) => x !== id) } : { ...w, chats: w.chats.filter((x) => x !== id) })}>${name}${icons.close()}</button>`;
    return html`
      <div class="pack-where" data-pack-where=${pack}>
        ${segmented({ name: `where-${pack}`, label: say.owner.packWhere, value: w.everywhere ? 'everyone' : 'chosen',
          options: [['everyone', say.owner.scopeEveryone], ['chosen', say.owner.scopeChosen]] as const,
          onChange: (v) => set({ ...w, everywhere: v === 'everyone' }) })}
        ${w.everywhere ? nothing : html`
          ${pickedPeople.length + pickedChats.length === 0 ? html`<p class="hint" data-where-none>${say.owner.noneChosen}</p>`
            : html`<div class="chips" data-where-chips>${pickedPeople.map((p) => chip('person', p.gomId, p.name))}${pickedChats.map((c) => chip('chat', c.id, c.title))}</div>`}
          <div class="searchfield input">${icons.search()}
            <input type="search" aria-label=${say.owner.findPeopleChats} placeholder=${say.owner.findPeopleChats} autocomplete="off" maxlength=${limits().nameChars} data-where-find
              .value=${query} @input=${(e: Event) => { peopleQuery = { ...peopleQuery, [pack]: (e.target as HTMLInputElement).value }; update(); }}></div>
          <ul class="pack-results" data-where-results>${results.map((r) => html`
            <li><button class="pack-result" type="button" data-where-person=${r.kind === 'person' ? r.id : nothing} data-where-chat=${r.kind === 'chat' ? r.id : nothing}
              @click=${() => set(r.kind === 'person' ? { ...w, people: [...w.people, r.id] } : { ...w, chats: [...w.chats, r.id] })}>
              ${icons.plus()}<span class="t"><b>${r.name}</b>${r.small === '' ? nothing : html`<small>${r.small}</small>`}</span><span class="tag">${r.kind === 'person' ? say.owner.personTag : say.owner.chatTag}</span></button></li>`)}</ul>
          <p class="hint">${say.owner.chosenHint}</p>`}
        <button class="btn secondary small" type="button" data-where-save ?disabled=${packBusy} @click=${() => void saveWhere(pack)}>${say.owner.saveWhere}</button>
        ${whereSaved === pack ? html`<span class="hint" role="status">${say.owner.whereSaved}</span>` : nothing}
      </div>`;
  };

  async function saveWhere(pack: string): Promise<void> {
    const w = where[pack] ?? { everywhere: true, chats: [], people: [] };
    packError = null;
    const result = await api.setPackWhere(pack, w.everywhere ? { everywhere: true, chats: [], people: [] } : w);
    if (!result.ok) { packError = result; update(); return; }
    whereSaved = pack;
    update();
  }

  async function loadPacks(): Promise<void> {
    const [result, list, everyone] = await Promise.all([api.stickerPacks(), api.conversations(), api.members()]);
    if (result.ok) {
      packs = result.data;
      where = Object.fromEntries(packs.map((p) => [p.id, { everywhere: p.everywhere !== false, chats: p.chats ?? [], people: p.people ?? [] }]));
    } else packError = result;
    if (list.ok) chats = list.data.filter((c) => !c.hidden).map((c) => ({ id: c.id, title: c.title ?? '…' }));
    // Members still using Gom; the owner has every pack already.
    if (everyone.ok) people = everyone.data.filter((m) => !m.isOwner && !m.disabled && !m.deleted).map((m) => ({ gomId: m.gomId, name: m.displayName }));
    update();
  }

  async function createPack(): Promise<void> {
    if (packBusy) return;
    packBusy = true; packError = null; update();
    const result = await api.createStickerPack(packName);
    packBusy = false;
    if (!result.ok) { packError = result; update(); return; }
    packName = '';
    await loadPacks();
    changed();
  }

  /** One picture at a time, in the order picked; the first that fails says why, and the rest still go. */
  async function addStickers(pack: string, files: File[]): Promise<void> {
    if (packBusy || files.length === 0) return;
    packBusy = true; packError = null; update();
    for (const file of files) {
      const result = await api.addSticker(pack, file);
      if (!result.ok) packError ??= result;
    }
    packBusy = false;
    await loadPacks();
  }

  async function removeSticker(id: string): Promise<void> {
    const result = await api.deleteSticker(id);
    if (!result.ok) { packError = result; update(); return; }
    await loadPacks();
  }

  async function deletePack(id: string): Promise<void> {
    const result = await api.deleteStickerPack(id);
    deletingPack = null;
    if (!result.ok) { packError = result; update(); return; }
    await loadPacks();
    changed();
  }

  /** The "..." of a row: opens its menu, which closes again to this button. */
  const moreButton = (kind: 'member' | 'invite', id: string, label: string) => html`
    <button class="ib li-more" type="button" data-row-more=${`${kind}:${id}`} aria-label=${label} aria-haspopup="menu"
      aria-expanded=${menu?.kind === kind && menu.id === id ? 'true' : 'false'}
      @click=${(e: MouseEvent) => { menu = { kind, id, at: menuPoint(e) }; update(); root.querySelector<HTMLElement>('[data-row-actions] [role="menuitem"]')?.focus(); }}>${icons.more()}</button>`;

  const inviteRow = (i: Invite) => html`
    <li class="li invite" data-invite=${i.id} data-status=${i.status}>
      <div class="t">
        <b>${STATUS[i.status]}</b>
        <small>${say.owner.inviteLine(i.uses, String(i.maxUses ?? '∞'), formatTime(i.createdAt), i.status === 'expired' ? say.owner.hasExpired : say.owner.expires(formatTime(i.expiresAt)))}</small>
        ${i.group ? html`<small data-invite-group>${say.owner.intoGroup(i.group.title ?? '…')}</small>` : nothing}
        ${i.members.length === 0 ? nothing : html`<small data-joined>${say.owner.joined(i.members.map((m) => `${m.displayName} (@${m.gomId})`).join(', '))}</small>`}
      </div>
      ${i.status === 'active' ? moreButton('invite', i.id, say.owner.inviteOptions) : nothing}
    </li>`;

  const memberRow = (m: Member) => html`
    <li class="li" data-member=${m.gomId}>
      <div class="t"><b>${m.displayName}${m.isOwner ? html`<span class="tag">${say.owner.ownerTag}</span>` : nothing}${m.deleted ? html`<span class="tag">${say.owner.deletedTag}</span>` : m.disabled ? html`<span class="tag">${say.owner.disabledTag}</span>` : nothing}</b><small>@${m.gomId}</small></div>
      ${m.isOwner || m.deleted ? nothing : moreButton('member', m.gomId, say.friends.optionsFor(m.displayName))}
    </li>`;

  /** The open row's actions: a member's reset link and lock or unlock, or an invite's revoke. Each closes the menu first. */
  const menuOf = () => {
    if (menu === null) return nothing;
    const { kind, id } = menu;
    const pick = (run: () => void) => () => { closeMenu(false); run(); };
    if (kind === 'invite') return menuView(say.owner.inviteOptions, [menuItem('revoke', icons.block(), say.owner.revokeInvite, pick(() => { asking = { kind: 'revoke', id, busy: false }; update(); }), true)], () => closeMenu());
    const m = members.find((x) => x.gomId === id);
    if (m === undefined) return nothing;
    return menuView(say.friends.optionsFor(m.displayName), m.disabled
      ? [menuItem('enable', icons.unlock(), say.owner.enable, pick(() => void setDisabled(id, false)))]
      : [menuItem('reset', icons.key(), say.owner.makeReset, pick(() => void makeReset(id))),
        menuItem('disable', icons.lock(), say.owner.disable, pick(() => { asking = { kind: 'lock', id, busy: false }; update(); }), true)], () => closeMenu());
  };

  /** Closes the menu; by Escape, a tap outside or "Đóng", the focus goes back to the row's "...". */
  function closeMenu(refocus = true): void {
    const was = menu;
    menu = null;
    update();
    if (refocus && was !== null) root.querySelector<HTMLElement>(`[data-row-more="${was.kind}:${was.id}"]`)?.focus();
  }

  const linkBox = () => link === null ? nothing : html`
    <div class="card">
      <label for="link">${say.owner.linkOnce}</label>
      <div class="input"><input id="link" data-link readonly type="text" .value=${link.url}>
        <button class="ib" type="button" data-copy aria-label=${say.friends.copyLink} @click=${copyLink}>${icons.copy()}</button></div>
      <p class="hint">${link.note}</p>
      <p class="hint" role="status">${copied}</p>
    </div>`;

  /** A request, with all its note: Approve is the button; Refuse asks first, in the row. */
  const requestRow = (r: JoinRequest) => html`
    <li class="li request" data-join-request=${r.gomId}>
      <div class="t"><b>${r.displayName}</b><small>@${r.gomId} · ${say.owner.askedAt(formatTime(r.requestedAt))}</small>
        <span class="request-note">${r.note}</span></div>
      ${refusing === r.gomId ? html`
        <div class="ask" role="group" data-refuse-ask><p>${say.owner.refuseAsk(r.displayName)}</p>
          <button class="btn small danger" type="button" data-refuse-yes @click=${() => { refusing = null; void answer(() => api.refuseJoin(r.gomId)); }}>${say.owner.refuse}</button>
          <button class="btn secondary small" type="button" data-refuse-no @click=${() => { refusing = null; update(); }}>${say.common.no}</button></div>`
      : html`
        <div class="acts">
          <button class="btn small" type="button" data-approve @click=${() => answer(() => approveInto === '' ? api.approveJoin(r.gomId) : api.approveJoin(r.gomId, approveInto))}>${say.owner.approve}</button>
          ${r.refused
            ? html`<button class="btn secondary small" type="button" data-delete-request @click=${() => answer(() => api.deleteJoin(r.gomId))}>${say.owner.remove}</button>`
            : html`<button class="btn secondary small" type="button" data-refuse @click=${() => { refusing = r.gomId; update(); }}>${say.owner.refuse}</button>`}
        </div>`}
    </li>`;

  /** A choice of one of the owner's groups, or none; shown only when there is a group to choose. */
  const groupField = (id: string, label: string, value: string, pick: (v: string) => void) => groups.length === 0 ? nothing : html`
    <div class="field"><label for=${id}>${label}</label>
      <select id=${id} name=${id} data-group-choice=${id} @change=${(e: Event) => pick((e.target as HTMLSelectElement).value)}>
        <option value="" ?selected=${value === ''}>${say.owner.noGroup}</option>
        ${groups.map((g) => html`<option value=${g.id} ?selected=${g.id === value}>${g.title}</option>`)}</select></div>`;

  /** A list that starts folded: past links, refused requests. Its count is in its title, so nothing hides unseen. */
  const folded = (title: string, attr: string, body: unknown) => html`
    <details class="fold" data-fold=${attr}><summary>${icons.chevron()}<span>${title}</span></summary>${body}</details>`;

  const requestsView = () => {
    const waiting = requests.filter((r) => !r.refused);
    const refused = requests.filter((r) => r.refused);
    return html`
      <div class="pick" data-sign-up-switch><input type="checkbox" id="sign-up-open" data-sign-up-open .checked=${signUpOpen}
        @change=${(e: Event) => void setOpen((e.target as HTMLInputElement).checked)}><label for="sign-up-open">${say.owner.openSignUp}</label></div>
      ${waiting.length === 0 && !signUpOpen ? nothing : html`
        <h2 class="section">${say.owner.waitingCount(waiting.length)}</h2>
        ${waiting.length === 0 ? nothing : groupField('approve-into', say.owner.approveInto, approveInto, (v) => { approveInto = v; })}
        ${waiting.length === 0 ? html`<p class="hint" data-none-waiting>${say.owner.noneWaiting}</p>` : html`<ul class="list" data-waiting-list>${waiting.map(requestRow)}</ul>`}`}
      ${refused.length === 0 ? nothing : folded(say.owner.refusedCount(refused.length), 'refused', html`<ul class="list" data-refused-list>${refused.map(requestRow)}</ul>`)}`;
  };

  const contactRow = (c: ContactMessage) => html`
    <li class="li" data-contact=${c.id}>
      <div class="t"><small>${formatTime(c.createdAt)}${c.replyTo === null ? nothing : html` · ${say.owner.contactReply(c.replyTo)}`}</small>
        <span class="request-note">${c.body}</span></div>
      <button class="btn secondary small" type="button" data-delete-contact @click=${() => { asking = { kind: 'letter', id: c.id, busy: false }; update(); }}>${say.owner.remove}</button>
    </li>`;

  const contactsView = () => html`
    <p class="hint">${say.owner.contactNote(limits().contactKeepDays)}</p>
    ${contacts.length === 0 ? html`<p class="hint" data-no-contact>${say.owner.noContact}</p>` : html`<ul class="list" data-contact-list>${contacts.map(contactRow)}</ul>`}`;

  const invitesView = () => {
    const active = invites.filter((i) => i.status === 'active');
    const past = invites.filter((i) => i.status !== 'active');
    return html`
      <div class="card invite-form">
        <div class="field" data-invite-days><span class="field-title">${say.owner.validFor}</span>
          ${segmented({ name: 'invite-days', label: say.owner.validFor, value: String(days), options: DAYS.map((d) => [String(d), say.owner.days(d)] as const),
            onChange: (v) => { days = Number(v); update(); } })}</div>
        <div class="field" data-invite-uses><span class="field-title">${say.owner.letsIn}</span>
          ${segmented({ name: 'invite-uses', label: say.owner.letsIn, value: String(uses), options: USES.map((u) => [String(u), u === 0 ? say.owner.anyNumber : say.owner.people(u)] as const),
            onChange: (v) => { uses = Number(v); update(); } })}</div>
        ${groupField('invite-group', say.owner.addToGroup, group, (v) => { group = v; })}
        <button class="btn" type="button" data-create-invite @click=${makeInvite}>${say.owner.makeInvite}</button>
      </div>
      ${linkBox()}
      ${active.length === 0 ? html`<p class="hint" data-no-active>${say.owner.noActive}</p>` : html`<ul class="list" data-active-invites>${active.map(inviteRow)}</ul>`}
      ${past.length === 0 ? nothing : folded(say.owner.pastLinks(past.length), 'past', html`<ul class="list" data-past-invites>${past.map(inviteRow)}</ul>`)}`;
  };

  /** Everyone, or the locked ones, narrowed by what was typed (without accents). */
  const shownMembers = (): Member[] => members.filter((m) => (only === 'all' || m.disabled) && (query.trim() === '' || matches(`${m.displayName} ${m.gomId}`, query)));

  const membersView = () => {
    const tab = (id: 'all' | 'locked', label: string, count: number) => html`
      <button class="tab" type="button" role="tab" data-member-filter=${id} aria-selected=${only === id ? 'true' : 'false'}
        @click=${() => { only = id; update(); }}>${label} <span class="count">${count}</span></button>`;
    const shown = shownMembers();
    return html`
      ${linkBox()}
      <div class="tabs" role="tablist" aria-label=${say.owner.members}>${tab('all', say.owner.everyone, members.length)}${tab('locked', say.owner.disabledTag, members.filter((m) => m.disabled).length)}</div>
      <div class="searchfield input">${icons.search()}
        <input type="search" name="member-search" aria-label=${say.owner.findMembers} placeholder=${say.owner.findMembers} autocomplete="off" maxlength=${limits().nameChars}
          .value=${query} @input=${(e: Event) => { query = (e.target as HTMLInputElement).value; update(); }}></div>
      ${shown.length === 0 ? html`<p class="hint" data-no-member>${say.owner.noMember}</p>` : html`<ul class="list" data-member-list>${shown.map(memberRow)}</ul>`}`;
  };

  const body = () => {
    switch (part) {
      case 'invites': return invitesView();
      case 'requests': return requestsView();
      case 'members': return membersView();
      case 'stickers': return packsView();
      case 'contact': return contactsView();
    }
  };

  /** The question being asked before something hard to undo: locking an account, revoking an invite, deleting a contact letter. */
  let asking: { kind: 'lock' | 'revoke' | 'letter'; id: string; busy: boolean } | null = null;
  const questionView = () => {
    if (asking === null) return nothing;
    const a = asking;
    const no = () => { asking = null; update(); };
    const yes = (run: () => Promise<void>) => () => { a.busy = true; update(); void run().then(() => { asking = null; update(); }); };
    if (a.kind === 'lock') {
      const m = members.find((x) => x.gomId === a.id);
      if (m === undefined) return nothing;
      return question({ title: say.owner.lockQ, thing: html`<b>${m.displayName}</b><small>@${m.gomId}</small>`, effect: say.owner.lockEffect, act: say.owner.lockAct, danger: true, busy: a.busy,
        onYes: yes(() => setDisabled(a.id, true)), onNo: no });
    }
    if (a.kind === 'revoke') {
      const i = invites.find((x) => x.id === a.id);
      if (i === undefined) return nothing;
      return question({ title: say.owner.revokeQ, thing: html`<b>${STATUS[i.status]}</b><small>${say.owner.inviteLine(i.uses, String(i.maxUses ?? '∞'), formatTime(i.createdAt), say.owner.expires(formatTime(i.expiresAt)))}</small>`, effect: say.owner.revokeEffect, act: say.owner.revokeAct, danger: true, busy: a.busy,
        onYes: yes(() => revoke(a.id)), onNo: no });
    }
    const c = contacts.find((x) => x.id === a.id);
    if (c === undefined) return nothing;
    return question({ title: say.owner.letterQ, thing: html`<small>${formatTime(c.createdAt)}</small><span class="request-note">${c.body}</span>`, effect: say.owner.letterEffect, act: say.owner.letterAct, danger: true, busy: a.busy,
      onYes: yes(async () => { await answer(() => api.deleteContact(a.id)); }), onNo: no });
  };

  const view = () => html`<div class="page owner-part" data-owner-part=${part}>${errorBox(error)}${body()}</div>${menuOf()}${questionView()}`;
  const update = () => { render(view(), root); placeMenu(root.querySelector<HTMLElement>('[data-row-actions]'), menu?.at); showQuestions(root); };

  const show = (issued: Issued, note: string) => { link = { url: origin + issued.path, note }; copied = ''; error = null; };

  /** What this part shows, and nothing else. */
  async function reload(): Promise<void> {
    if (part === 'stickers') { await loadPacks(); return; }
    if (part === 'invites') { const i = await api.invites(); if (i.ok) invites = i.data; else error = i; }
    if (part === 'invites' || part === 'requests') {
      const c = await api.conversations();
      if (c.ok) groups = c.data.filter((x) => x.kind === 'group' && (x.role === 'leader' || x.role === 'deputy')).map((x) => ({ id: x.id, title: x.title ?? '…' }));
    }
    if (part === 'members') { const m = await api.members(); if (m.ok) members = m.data; else error = m; }
    if (part === 'requests') { const r = await api.signUpRequests(); if (r.ok) { signUpOpen = r.data.open; requests = r.data.requests; } else error = r; }
    if (part === 'contact') { const c = await api.contactMessages(); if (c.ok) contacts = c.data.messages; else error = c; }
    update();
  }

  /** Approve, refuse or delete a request, or delete a message; then the list again, and the menu's count. */
  async function answer(act: () => Promise<{ ok: true } | Failure>): Promise<void> {
    error = null;
    const result = await act();
    if (!result.ok) error = result;
    await reload();
    changed();
  }

  async function setOpen(open: boolean): Promise<void> {
    error = null;
    const result = await api.setSignUpOpen(open);
    if (result.ok) signUpOpen = open; else error = result;
    update();
    changed();
  }

  async function makeInvite(): Promise<void> {
    const result = await api.createInvite(group === '' ? { days, uses } : { days, uses, group });
    if (!result.ok) { error = result; update(); return; }
    const into = groups.find((g) => g.id === group);
    show(result.data, say.owner.inviteMade(days, uses === 0 ? say.owner.anyone : uses === 1 ? say.owner.onePerson : say.owner.upTo(uses))
      + (into === undefined ? '' : ` ${say.owner.inviteGroup(into.title)}`));
    await reload();
    changed();
  }

  async function makeReset(gomId: string): Promise<void> {
    const result = await api.resetLink(gomId);
    if (!result.ok) { error = result; update(); return; }
    show(result.data, say.owner.resetMade);
    update();
  }

  async function setDisabled(gomId: string, disabled: boolean): Promise<void> {
    const result = await (disabled ? api.disableMember(gomId) : api.enableMember(gomId));
    if (!result.ok) { error = result; update(); return; }
    error = null;
    await reload();
  }

  async function revoke(id: string): Promise<void> {
    const result = await api.revokeInvite(id);
    if (!result.ok) { error = result; update(); return; }
    await reload();
    changed();
  }

  async function copyLink(): Promise<void> {
    if (link === null) return;
    try { await navigator.clipboard.writeText(link.url); copied = say.friends.copied; } catch { copied = say.friends.copyFailed; }
    update();
  }

  update();
  void api.me().then(async (result) => {
    if (!result.ok) {
      if (result.error === 'unauthorized') go('/sign-in'); else { error = result; update(); }
      return;
    }
    if (!result.data.isOwner) { go('/'); return; }
    await reload();
  });
}
