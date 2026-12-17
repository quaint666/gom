import type { ComponentChildren } from 'preact';
import { inLit } from '../view/inlit.js';
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import type { Attachment, MediaItem } from '../api.js';
import * as icons from '../icons.js';
import { say } from '../say.js';
import { createZoomer, touchListeners, zoomControls } from '../zoom.js';
import { clock, listTime, playLength, type Shown } from './model.js';
import type { Page } from './page.js';

/** The browser says when a scroll has come to rest; where it does not, a pause in scrolling stands in for it. */
const SCROLL_END = typeof window !== 'undefined' && 'onscrollend' in window;

/** One picture in the viewer, with the message it came in. */
export interface Slide { attachment: Attachment; messageId: string; sender: { id: string; displayName: string }; body: string; createdAt: string; sent: boolean }

/** What the viewer needs from the page around it. */
export interface ViewerContext {
  openId(): string | null;
  myId(): string | undefined;
  thread(conversation: string): { messages: readonly Readonly<Shown>[]; pending: readonly Readonly<Shown>[] };
  /** The conversation's pictures as the information panel lists them, newest message first. */
  media(conversation: string): { image: { items: MediaItem[]; hasMore: boolean; loaded: boolean } };
  loadMedia(conversation: string, kind: 'image', older?: boolean, to?: string): Promise<void>;
  forward(attachment: Attachment): void;
  reveal(message: string, conversation: string): void;
  /** A caption's words, with its links. */
  words(body: string): ComponentChildren;
}

/** The pictures shown large over everything, and stepped through. */
export function createViewer(page: Page, chat: ViewerContext) {
  const { root, deps, update } = page;
  /**
   * The picture shown large, in which conversation. `local` is the message, for a picture still being sent (the server does not list
   * it yet): then the viewer steps only through that message's pictures.
   */
  let viewer: { conversation: string; attachmentId: string; local: string | null } | null = null;

  /** The zoom of the picture the viewer shows (not of a video). */
  const zoomer = createZoomer(() => viewer === null ? null : root.querySelector<HTMLElement>(`[data-viewer-slide="${viewer.attachmentId}"]`), () => update());

  const zoomTouch = touchListeners(zoomer);

  const zoomWheel = { passive: false, handleEvent: (e: WheelEvent) => zoomer.wheel(e) };

  /** After the next draw, move the viewer's strip to the current picture, at once: on opening, on a step, or when pictures came in front. */
  let viewerSync = false;

  /**
   * The pictures the viewer steps through, oldest first: all of the conversation's that the side panel's list has (the list grows
   * as older pages are asked for), or, for a picture the list does not have (yet), only the pictures of its own message.
   */
  function slidesOf(v: NonNullable<typeof viewer>): Slide[] {
    const items = chat.media(v.conversation).image.items;
    if (v.local === null && items.some((i) => i.attachment.id === v.attachmentId)) {
      // The list is newest message first; a stable sort keeps the sender's order inside one message.
      return [...items].sort((a, b) => a.seq - b.seq).map((i) => ({ attachment: i.attachment, messageId: i.messageId, sender: i.sender, body: i.body, createdAt: i.createdAt, sent: true }));
    }
    const t = chat.thread(v.conversation);
    const m = [...t.messages, ...t.pending].find((x) => v.local !== null ? x.id === v.local : x.attachments?.some((a) => a.id === v.attachmentId));
    if (m === undefined) return [];
    return (m.attachments ?? []).filter((a) => a.kind === 'image' && !a.removed)
      .map((a) => ({ attachment: a, messageId: m.id, sender: m.sender, body: m.body, createdAt: m.createdAt, sent: m.seq > 0 }));
  }

  /** Opens the viewer on a picture. A sent one is looked up in the conversation's list, so the viewer can go on to the other messages' pictures. */
  function openViewer(conversation: string, attachmentId: string, local: string | null): void {
    zoomer.reset();
    viewer = { conversation, attachmentId, local };
    viewerSync = true;
    update();
    if (local === null) void findInList(conversation, attachmentId);
  }

  function closeViewer(): void {
    zoomer.reset();
    viewer = null;
    viewerSync = false;
    update();
  }

  /**
   * Brings the conversation's pictures back to this one, in one request after the first page (or none, when it is there). Until then,
   * or when it is further back than the server goes in one jump, the viewer shows its message's pictures only.
   */
  async function findInList(conversation: string, attachmentId: string): Promise<void> {
    const list = chat.media(conversation).image;
    if (!list.loaded) await chat.loadMedia(conversation, 'image', false, attachmentId);
    if (viewer?.attachmentId !== attachmentId || !list.hasMore || list.items.some((i) => i.attachment.id === attachmentId)) return;
    await chat.loadMedia(conversation, 'image', true, attachmentId);
  }

  /** Moves the viewer one picture back (-1) or on (1). At the oldest picture with older ones on the server, they are asked for first. */
  async function stepViewer(by: -1 | 1): Promise<void> {
    if (viewer === null) return;
    const v = viewer;
    let slides = slidesOf(v);
    let i = slides.findIndex((s) => s.attachment.id === v.attachmentId);
    const list = chat.media(v.conversation).image;
    if (by < 0 && i === 0 && v.local === null && list.hasMore && slides.length === list.items.length) {
      await chat.loadMedia(v.conversation, 'image', true);
      if (viewer !== v) return;
      slides = slidesOf(v);
      i = slides.findIndex((s) => s.attachment.id === v.attachmentId);
    }
    const next = slides[i + by];
    if (next === undefined) return;
    zoomer.reset();
    v.attachmentId = next.attachment.id;
    viewerSync = true;
    update();
  }

  /** A small picture in the strip under the viewer was chosen: that one, at once. At the oldest, older ones are asked for. */
  function jumpViewer(attachmentId: string): void {
    const v = viewer;
    if (v === null || v.attachmentId === attachmentId) return;
    zoomer.reset();
    v.attachmentId = attachmentId;
    viewerSync = true;
    update();
    const list = chat.media(v.conversation).image;
    const slides = slidesOf(v);
    if (v.local === null && slides[0]?.attachment.id === attachmentId && list.hasMore && slides.length === list.items.length) void chat.loadMedia(v.conversation, 'image', true);
  }

  /** Where the strip of pictures came to rest after a swipe: that picture is the current one. Near the oldest, older ones are asked for. */
  function onViewerSettle(track: HTMLElement): void {
    const v = viewer;
    if (v === null || track.clientWidth <= 0) return;
    const slides = slidesOf(v);
    const s = slides[Math.round(track.scrollLeft / track.clientWidth)];
    if (s !== undefined && s.attachment.id !== v.attachmentId) { zoomer.reset(); v.attachmentId = s.attachment.id; update(); }
    const list = chat.media(v.conversation).image;
    if (v.local === null && slides[0]?.attachment.id === v.attachmentId && list.hasMore && slides.length === list.items.length) void chat.loadMedia(v.conversation, 'image', true);
  }

  let settleTimer: number | null = null;

  /** Where "scrollend" is missing, a pause in scrolling stands in for it. */
  function onViewerScroll(track: HTMLElement): void {
    if (settleTimer !== null) deps.timer.clear(settleTimer);
    settleTimer = deps.timer.set(() => { settleTimer = null; onViewerSettle(track); }, 150);
  }

  /** The time a picture was sent, as the viewer says it: "22:22" today, "22:22 Hôm qua" or "22:22 3/12" before. */
  const sentAt = (iso: string): string => { const day = listTime(iso, deps.now()); return day === clock(iso) ? day : `${clock(iso)} ${day}`; };

  /**
   * The picture shown large, over everything: a modal dialog, so Escape, and the Back gesture on a phone, close it instead of
   * leaving the conversation. The pictures sit in a strip that the browser scrolls and snaps one at a time (a swipe on a phone);
   * the arrows and the arrow keys step too.
   */
  const viewerView = () => {
    if (viewer === null || chat.openId() === null || viewer.conversation !== chat.openId()) return nothing;
    const v = viewer;
    const slides = slidesOf(v);
    const i = slides.findIndex((s) => s.attachment.id === v.attachmentId);
    const current = slides[i];
    if (current === undefined) return nothing;   // its message was taken back or deleted for you
    const list = chat.media(v.conversation).image;
    const older = v.local === null && list.hasMore && slides.length === list.items.length;
    const who = current.sender.id === chat.myId() ? say.common.you : current.sender.displayName;
    return html`
      <dialog class="viewer" aria-label=${say.chat.viewer} data-viewer data-modal
        @close=${closeViewer}
        @keydown=${(e: KeyboardEvent) => {
          if (e.key === 'Escape') { e.preventDefault(); closeViewer(); }
          else if (e.key === 'ArrowLeft') { e.preventDefault(); void stepViewer(-1); }
          else if (e.key === 'ArrowRight') { e.preventDefault(); void stepViewer(1); }
          else if (current.attachment.kind !== 'video') zoomer.key(e);
        }}>
        <div class="viewer-bar">
          <span data-viewer-count aria-live="polite">${i + 1} / ${slides.length}${older ? '+' : ''}</span>
          <a class="ib" href=${`/api/attachments/${current.attachment.id}`} download=${current.attachment.name} aria-label=${say.chat.save} data-viewer-download>${icons.download()}</a>
          ${current.sent ? html`
            <button class="ib" type="button" data-viewer-forward aria-label=${say.chat.forwardPicture} @click=${() => { closeViewer(); chat.forward(current.attachment); }}>${icons.forward()}</button>
            <button class="ib" type="button" data-viewer-goto aria-label=${say.chat.goToMessage} @click=${() => { closeViewer(); chat.reveal(current.messageId, v.conversation); }}>${icons.reply()}</button>` : nothing}
          <button class="ib" type="button" data-viewer-close aria-label=${say.common.close} @click=${closeViewer}>${icons.close()}</button>
        </div>
        ${i > 0 || older ? html`<button class="ib vprev" type="button" data-viewer-prev aria-label=${say.chat.previousPicture} @click=${() => void stepViewer(-1)}>${icons.back()}</button>` : nothing}
        ${i < slides.length - 1 ? html`<button class="ib vnext" type="button" data-viewer-next aria-label=${say.chat.nextPicture} @click=${() => void stepViewer(1)}>${icons.next()}</button>` : nothing}
        <div class="vtrack ${zoomer.zoomed() ? 'zoomed' : ''}" data-viewer-track tabindex="0" aria-label=${say.chat.pictures}
          @scrollend=${SCROLL_END ? (e: Event) => onViewerSettle(e.currentTarget as HTMLElement) : nothing}
          @scroll=${SCROLL_END ? nothing : (e: Event) => onViewerScroll(e.currentTarget as HTMLElement)}
          @wheel=${zoomWheel} @pointerdown=${zoomer.down} @pointermove=${zoomer.move} @pointerup=${zoomer.up} @pointercancel=${zoomer.up}
          @touchstart=${zoomTouch.start} @touchmove=${zoomTouch.move} @touchend=${zoomTouch.end} @touchcancel=${zoomTouch.end}
          @click=${(e: MouseEvent) => { if ((e.target as Element).classList.contains('vslide') && !zoomer.zoomed() && !zoomer.dragged()) closeViewer(); }}>
          ${repeat(slides, (s) => s.attachment.id, (s, k) => html`
            <div class="vslide" role="group" aria-roledescription=${say.chat.pictureRole} aria-label=${`${k + 1} / ${slides.length}`} data-viewer-slide=${s.attachment.id}>
              ${s.attachment.kind === 'video'
                ? html`<video class="vimg" controls playsinline preload="none" src=${`/api/attachments/${s.attachment.id}`} poster=${`/api/attachments/${s.attachment.id}/thumb`}
                    width=${s.attachment.width ?? nothing} height=${s.attachment.height ?? nothing} aria-label=${say.chat.videoLabel(s.attachment.name, playLength(s.attachment.durationMs))}></video>`
                : html`<img class="vimg" src=${`/api/attachments/${s.attachment.id}`} alt=${s.attachment.name} loading="lazy" decoding="async"
                width=${s.attachment.width ?? nothing} height=${s.attachment.height ?? nothing} draggable="false">`}</div>`)}
        </div>
        ${current.attachment.kind === 'video' ? nothing : zoomControls(zoomer)}
        <div class="viewer-foot" data-viewer-foot>
          <div class="vwho"><b>${who}</b><small>${sentAt(current.createdAt)}</small></div>
          ${current.body === '' ? nothing : html`<p class="vcap" data-viewer-caption>${inLit(() => chat.words(current.body))}</p>`}
        </div>
        ${slides.length < 2 ? nothing : html`
          <div class="vthumbs" data-viewer-thumbs role="group" aria-label=${say.chat.pictures}>
            ${repeat(slides, (s) => s.attachment.id, (s, k) => html`
              <button class="vthumb" type="button" data-viewer-thumb=${s.attachment.id} aria-label=${`${k + 1} / ${slides.length}`} aria-current=${k === i ? 'true' : nothing}
                @click=${() => jumpViewer(s.attachment.id)}><img src=${`/api/attachments/${s.attachment.id}/thumb`} alt="" loading="lazy" decoding="async">
                ${s.attachment.kind === 'video' ? html`<span class="tray-play" aria-hidden="true">${icons.play()}</span>` : nothing}</button>`)}
          </div>`}
      </dialog>`;
  };

  /** After a draw: moves the strip to the current picture, if it was asked for. */
  function place(): void {
    const track = root.querySelector<HTMLElement>('[data-viewer-track]');
    if (viewer === null || !viewerSync || track === null) return;
    // The strip of small pictures (a computer's) keeps the current one in view.
    root.querySelector<HTMLElement>('[data-viewer-thumbs] [aria-current="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
    if (track.clientWidth <= 0) return;
    const i = slidesOf(viewer).findIndex((s) => s.attachment.id === viewer!.attachmentId);
    const left = Math.max(0, i) * track.clientWidth;
    track.scrollLeft = left;
    viewerSync = false;
  }

  return {
    open: openViewer,
    close: closeViewer,
    view: viewerView,
    place,
    /** The conversation whose pictures are shown, or null. */
    conversation: (): string | null => viewer?.conversation ?? null,
    /** Its pictures changed (one arrived, left or an older page came): the strip is placed again after the next draw. */
    changed(conversation: string): void { if (viewer?.conversation === conversation) viewerSync = true; },
  };
}
