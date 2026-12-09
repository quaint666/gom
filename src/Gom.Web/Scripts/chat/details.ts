import { html, nothing, type TemplateResult } from 'lit-html';
import { live as liveValue } from 'lit-html/directives/live.js';
import type { Attachment, ChatEvent, ChatMessage, Conversation, GroupMember, MediaItem } from '../api.js';
import * as icons from '../icons.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { clip, errorText, formatSize } from '../text.js';
import { CLIP, clock, listTime, mergeMedia, playLength } from './model.js';
import type { Page } from './page.js';
import type { Thread } from './store.js';

/** Which list of the side panel an attachment is in: videos are with the pictures, as in a phone's gallery. */
const shelf = (a: Attachment): 'image' | 'file' => a.kind === 'file' ? 'file' : 'image';

/** What the information panel needs from the page around it. */
export interface DetailsContext {
  myId(): string | undefined;
  members(conversation: string): GroupMember[] | undefined;
  isMuted(c: Conversation): boolean;
  bell(c: Conversation): void;
  look(c: Conversation): void;
  search(): void;
  reveal(m: ChatMessage): void;
  view(conversation: string, attachment: string): void;
  /** The viewer's pictures changed under it. */
  picturesChanged(conversation: string): void;
  /** What is inside the panel (`infopane.ts`). */
  pane(c: Conversation): TemplateResult;
  closeInfoPage(): void;
  back(): void;
  note(words: string): void;
}

/** A conversation's information beside the thread or as a phone's page: its pictures and files, pins, mute and disappearing messages. */
export function createDetails(page: Page, chat: DetailsContext) {
  const { api, deps, update } = page;
  /** What the side panel lists for a conversation, asked of the server a page at a time (not only what the thread has loaded). */
  interface MediaList { items: MediaItem[]; hasMore: boolean; loading: boolean; loaded: boolean }

  const mediaLists = new Map<string, Record<'image' | 'file', MediaList>>();

  function mediaOf(id: string): Record<'image' | 'file', MediaList> {
    let m = mediaLists.get(id);
    if (m === undefined) { m = { image: { items: [], hasMore: false, loading: false, loaded: false }, file: { items: [], hasMore: false, loading: false, loaded: false } }; mediaLists.set(id, m); }
    return m;
  }

  /** Asks the server for a page of the side panel's list: the first (once), or the next one after what is shown. A failure leaves the list as it is. */
  /** A page of the list; `more`: the one after what is here; `to`: every one back to that picture at once. */
  async function loadMedia(id: string, kind: 'image' | 'file', more = false, to?: string): Promise<void> {
    const list = mediaOf(id)[kind];
    if (list.loading || (more ? !list.hasMore : list.loaded)) return;
    list.loading = true;
    update();
    const result = await api.media(id, kind, more ? list.items[list.items.length - 1]?.seq : undefined, to);
    list.loading = false;
    if (result.ok) {
      list.items = mergeMedia(list.items, result.data.items);
      list.hasMore = result.data.hasMore;
      list.loaded = true;
      // Older pictures come in front of the one the viewer shows: the strip is moved so the same picture stays in view.
      if (kind === 'image') chat.picturesChanged(id);
    }
    update();
  }

  /** The pictures and files of the open conversation, in the side panel. A new page comes with "Xem thêm". */
  const media = (id: string) => {
    const { image, file } = mediaOf(id);
    const more = (kind: 'image' | 'file', list: MediaList) => !list.hasMore ? nothing
      : html`<button class="btn secondary small" type="button" data-info-more=${kind} ?disabled=${list.loading} @click=${() => void loadMedia(id, kind, true)}>${say.common.seeMore}</button>`;
    return html`
      ${image.items.length === 0 ? nothing : html`<h3>${say.chat.picturesHeading}</h3>
        <div class="info-media" data-info-media>${image.items.map(({ attachment: a }) => html`
          <button class=${`pic ${a.kind === 'video' ? 'vtile' : ''}`} type="button" data-info-pic=${a.id} aria-label=${a.kind === 'video' ? say.chat.videoLabel(a.name, playLength(a.durationMs)) : a.name} @click=${() => chat.view(id, a.id)}><img src=${`/api/attachments/${a.id}/thumb`} alt="" loading="lazy">${a.kind === 'video' ? html`<span class="tray-play" aria-hidden="true">${icons.play()}</span>` : nothing}</button>`)}</div>
        ${more('image', image)}`}
      ${file.items.length === 0 ? nothing : html`<h3>${say.chat.filesHeading}</h3>
        <ul class="info-list" data-info-files>${file.items.map(({ attachment: a }) => html`<li><a class="filecard" href=${`/api/attachments/${a.id}`} download=${a.name}>${icons.file()}<span class="fi"><b>${a.name}</b><small>${formatSize(a.size)}</small></span></a></li>`)}</ul>
        ${more('file', file)}`}`;
  };

  /**
   * The panel beside a thread: who it is, ways to find things in it, what is pinned, and who is in a group. As a phone's page
   * (`page`) it also ends with what the list's menu offers for the conversation.
   */
  const infoPanel = (c: Conversation, t: Thread, page = false) => {
    paneNow = { t, page };
    return html`
    <aside class="info" aria-label=${say.chat.info} data-info-panel>
      ${chat.pane(c)}
    </aside>`;
  };

  /** What the panel is drawing now (the group pane asks for the thread's pins and whether this is a phone's page). */
  let paneNow: { t: Thread; page: boolean } | null = null;

  /** Search in the conversation, mute and its colours, with how long a mute lasts. */
  const infoActions = (c: Conversation) => html`
      <div class="info-actions">
        <button class="btn secondary small" type="button" data-info-search aria-label=${say.chat.searchMessages} title=${say.chat.searchMessages} @click=${() => { if (paneNow?.page) chat.closeInfoPage(); chat.search(); }}>${icons.search()}<span class="lbl">${say.chat.searchMessages}</span></button>
        <button class="btn secondary small" type="button" data-info-mute aria-label=${chat.isMuted(c) ? say.common.unmute : say.common.mute} title=${chat.isMuted(c) ? say.common.unmute : say.common.mute} @click=${() => chat.bell(c)}>${chat.isMuted(c) ? icons.bellOff() : icons.bell()}<span class="lbl">${chat.isMuted(c) ? say.common.unmute : say.common.mute}</span></button>
        ${c.kind === 'announce' ? nothing : html`<button class="btn secondary small" type="button" data-info-look aria-label=${say.chat.look} title=${say.chat.look} @click=${() => chat.look(c)}>${icons.palette()}<span class="lbl">${say.chat.look}</span></button>`}
      </div>
      ${chat.isMuted(c) && c.mutedUntil ? html`<p class="hint" data-muted-until>${say.chat.mutedUntil(clock(c.mutedUntil))}</p>` : nothing}`;

  const infoPins = () => (paneNow?.t.pins.length ?? 0) === 0 ? nothing : html`
        <h3>${say.chat.pinned}</h3>
        <ul class="info-list">${paneNow!.t.pins.map((p) => html`<li><button type="button" class="result" data-info-pin=${p.id} @click=${() => chat.reveal(p)}>
          <b>${p.sender.id === chat.myId() ? say.common.you : p.sender.displayName}</b><small>${listTime(p.createdAt, deps.now())}</small>
          <span>${clip(p.body, CLIP.pin)}</span></button></li>`)}</ul>`;

  /** In a one-to-one chat either person may set it (the server checks they are still friends); in a group, the leader and the deputies. */
  const maySetDisappear = (c: Conversation): boolean => c.kind === 'direct'
    ? c.peer !== null && c.peer.deleted !== true
    : (chat.members(c.id) ?? []).some((m) => m.isMe && (m.role === 'leader' || m.role === 'deputy'));

  /** Whether the note about disappearing messages is shown by a tap (a mouse needs only to hover on the ⓘ, or the keyboard to reach it). */
  let disappearNoteOpen = false;

  /**
   * Disappearing messages, in the information panel: a choice for those who may set it, else what it is. What it cannot reach is a
   * small ⓘ beside the label whose popup floats over the panel, so the layout never moves.
   */
  const disappearRow = (c: Conversation) => {
    const now = c.disappearSeconds ?? null;
    const name = (s: number | null) => s === null ? say.chat.disappearOffChoice : say.chat.lasts(s);
    const closeNote = () => { disappearNoteOpen = false; update(); };
    return html`
      <div class="info-setting" data-info-disappear @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape' && disappearNoteOpen) { e.stopPropagation(); closeNote(); } }}>
        ${disappearNoteOpen ? html`<div class="scrim clear" data-note-scrim @click=${closeNote}></div>` : nothing}
        <div class="setting-head"><label for="disappear">${icons.clock()} ${say.chat.disappear}</label>
          <button class="ib note-btn" type="button" data-disappear-note aria-label=${say.chat.disappearAbout} aria-describedby="disappear-note" aria-expanded=${disappearNoteOpen ? 'true' : 'false'}
            @click=${() => { disappearNoteOpen = !disappearNoteOpen; update(); }}>${icons.info()}</button></div>
        <div class="note-pop" id="disappear-note" role="tooltip" ?data-open=${disappearNoteOpen}>${say.chat.disappearNote}</div>
        ${maySetDisappear(c) ? html`<select id="disappear" .value=${liveValue(String(now ?? ''))} @change=${(e: Event) => void setDisappear(c, (e.target as HTMLSelectElement).value)}>
            ${[null, ...limits().disappearChoices].map((s) => html`<option value=${s ?? ''} ?selected=${s === now}>${name(s)}</option>`)}</select>`
          : html`<b>${name(now)}</b>`}
      </div>`;
  };

  async function setDisappear(c: Conversation, value: string): Promise<void> {
    const seconds = value === '' ? null : Number(value);
    const before = c.disappearSeconds ?? null;
    c.disappearSeconds = seconds;   // the line in the conversation and the list follow from the server
    update();
    const result = await api.setDisappear(c.id, seconds);
    if (!result.ok) { c.disappearSeconds = before; chat.note(errorText(result)); update(); }
  }

  /** A phone: the information as a page over the thread, with a way back. */
  const infoSheet = (c: Conversation, t: Thread) => html`
    <div class="info-sheet" data-info-page>
      <header class="th-head"><button class="ib back" type="button" aria-label=${say.common.back} data-info-page-close @click=${chat.back}>${icons.back()}</button>
        <b>${say.chat.infoTitle}</b></header>
      ${infoPanel(c, t, true)}
    </div>`;

  /** Under a 1:1 conversation's name: their Gom ID only (H: the groups you share are in the info panel, so the line never wraps on a phone). */
  function peerLine(c: Conversation): string {
    if (c.peer?.deleted) return say.chat.accountDeletedShort;
    return c.peer?.gomId ? `@${c.peer.gomId}` : '';
  }

  /** The panel's lists follow the conversation: a new message's pictures and files join, one taken back leaves, changed words follow. */
  function follow(conversation: string, event: ChatEvent): void {
    const message = event.message;
    const lists = mediaLists.get(conversation);
    if (lists !== undefined) {
      if (event.kind === 'deleted') for (const k of ['image', 'file'] as const) lists[k].items = lists[k].items.filter((i) => i.messageId !== message.id);
      else if (event.kind === 'created') for (const a of message.attachments ?? []) lists[shelf(a)].items = mergeMedia(lists[shelf(a)].items, [{ attachment: a, messageId: message.id, seq: message.seq, createdAt: message.createdAt, sender: message.sender, body: message.body }]);
      else for (const k of ['image', 'file'] as const) lists[k].items = lists[k].items.map((i) => i.messageId === message.id ? { ...i, body: message.body } : i);
    }
  }

  return {
    panel: infoPanel,
    sheet: infoSheet,
    actions: infoActions,
    pins: infoPins,
    media,
    disappear: disappearRow,
    peerLine,
    lists: mediaOf,
    load: loadMedia,
    follow,
    removed(conversation: string, message: string): void {
      const lists = mediaLists.get(conversation);
      if (lists !== undefined) for (const k of ['image', 'file'] as const) lists[k].items = lists[k].items.filter((i) => i.messageId !== message);
    },
    forget(conversation: string): void { mediaLists.delete(conversation); },
  };
}
