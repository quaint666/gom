import type { ComponentChildren } from 'preact';
import type { Attachment, MediaItem } from '../api.js';
import * as icons from '../view/icons.js';
import { cannotOpen, isSealed, openingWords, pictureProps, pictureSrc } from './picture.js';
import { sealedVideo } from './sealedmedia.js';
import { Playable, unplayableLink } from './playable.js';
import { say } from '../say.js';
import { createZoomer, ZoomControls } from '../zoom.js';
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
  appFile(a: Attachment): void;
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
  const viewer$ = page.held<{ conversation: string; attachmentId: string; local: string | null } | null>(null);

  /** The zoom of the picture the viewer shows (not of a video). */
  const zoomer = createZoomer(() => viewer$.value === null ? null : root.querySelector<HTMLElement>(`[data-viewer-slide="${viewer$.value.attachmentId}"]`), () => update());

  /** After the next draw, move the viewer's strip to the current picture, at once: on opening, on a step, or when pictures came in front. */
  let viewerSync = false;

  /**
   * The pictures the viewer steps through, oldest first: all of the conversation's that the side panel's list has (the list grows
   * as older pages are asked for), or, for a picture the list does not have (yet), only the pictures of its own message.
   */
  function slidesOf(v: NonNullable<typeof viewer$.value>): Slide[] {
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
    viewer$.value = { conversation, attachmentId, local };
    viewerSync = true;
    if (local === null) void findInList(conversation, attachmentId);
  }

  function closeViewer(): void {
    zoomer.reset();
    viewer$.value = null;
    viewerSync = false;
  }

  /**
   * Brings the conversation's pictures back to this one, in one request after the first page (or none, when it is there). Until then,
   * or when it is further back than the server goes in one jump, the viewer shows its message's pictures only.
   */
  async function findInList(conversation: string, attachmentId: string): Promise<void> {
    const list = chat.media(conversation).image;
    if (!list.loaded) await chat.loadMedia(conversation, 'image', false, attachmentId);
    if (viewer$.value?.attachmentId !== attachmentId || !list.hasMore || list.items.some((i) => i.attachment.id === attachmentId)) return;
    await chat.loadMedia(conversation, 'image', true, attachmentId);
  }

  /** A video left behind would be heard over the next picture: every one but the current slide's is stopped. */
  function pauseOthers(current: string): void {
    for (const video of root.querySelectorAll<HTMLVideoElement>('[data-viewer] [data-viewer-slide] video')) {
      if (video.closest<HTMLElement>('[data-viewer-slide]')!.dataset['viewerSlide'] !== current) video.pause();
    }
  }

  /** Moves the viewer one picture back (-1) or on (1). At the oldest picture with older ones on the server, they are asked for first. */
  async function stepViewer(by: -1 | 1): Promise<void> {
    if (viewer$.value === null) return;
    const v = viewer$.value;
    let slides = slidesOf(v);
    let i = slides.findIndex((s) => s.attachment.id === v.attachmentId);
    const list = chat.media(v.conversation).image;
    if (by < 0 && i === 0 && v.local === null && list.hasMore && slides.length === list.items.length) {
      await chat.loadMedia(v.conversation, 'image', true);
      if (viewer$.value !== v) return;
      slides = slidesOf(v);
      i = slides.findIndex((s) => s.attachment.id === v.attachmentId);
    }
    const next = slides[i + by];
    if (next === undefined) return;
    zoomer.reset();
    v.attachmentId = next.attachment.id;
    pauseOthers(v.attachmentId);
    viewerSync = true;
  }

  /** A small picture in the strip under the viewer was chosen: that one, at once. At the oldest, older ones are asked for. */
  function jumpViewer(attachmentId: string): void {
    const v = viewer$.value;
    if (v === null || v.attachmentId === attachmentId) return;
    zoomer.reset();
    v.attachmentId = attachmentId;
    pauseOthers(attachmentId);
    viewerSync = true;
    const list = chat.media(v.conversation).image;
    const slides = slidesOf(v);
    if (v.local === null && slides[0]?.attachment.id === attachmentId && list.hasMore && slides.length === list.items.length) void chat.loadMedia(v.conversation, 'image', true);
  }

  /** Where the strip of pictures came to rest after a swipe: that picture is the current one. Near the oldest, older ones are asked for. */
  function onViewerSettle(track: HTMLElement): void {
    const v = viewer$.value;
    if (v === null || track.clientWidth <= 0) return;
    const slides = slidesOf(v);
    const s = slides[Math.round(track.scrollLeft / track.clientWidth)];
    if (s !== undefined && s.attachment.id !== v.attachmentId) { zoomer.reset(); v.attachmentId = s.attachment.id; pauseOthers(v.attachmentId); }
    const list = chat.media(v.conversation).image;
    if (v.local === null && slides[0]?.attachment.id === v.attachmentId && list.hasMore && slides.length === list.items.length) void chat.loadMedia(v.conversation, 'image', true);
  }

  let settleTimer: number | null = null;

  /** Where "scrollend" is missing, a pause in scrolling stands in for it. */
  function onViewerScroll(track: HTMLElement): void {
    if (settleTimer !== null) deps.timer.clear(settleTimer);
    settleTimer = deps.timer.set(() => { settleTimer = null; onViewerSettle(track); }, 150);
  }

  /** A small picture in the strip; one that cannot be shown leaves its place empty. */
  const thumb = (a: Attachment) => {
    const src = pictureSrc(deps.files, a, true);
    return src === false ? icons.file() : <img {...pictureProps(src, '')} alt="" loading="lazy" decoding="async" />;
  };

  /** The time a picture was sent, as the viewer says it: "22:22" today, "22:22 Hôm qua" or "22:22 3/12" before. */
  const sentAt = (iso: string): string => { const day = listTime(iso, deps.now()); return day === clock(iso) ? day : `${clock(iso)} ${day}`; };

  /**
   * The picture shown large, over everything: a modal dialog, so Escape, and the Back gesture on a phone, close it instead of
   * leaving the conversation. The pictures sit in a strip that the browser scrolls and snaps one at a time (a swipe on a phone);
   * the arrows and the arrow keys step too.
   */
  const viewerView = () => {
    if (viewer$.value === null || chat.openId() === null || viewer$.value.conversation !== chat.openId()) return null;
    const v = viewer$.value;
    const slides = slidesOf(v);
    const i = slides.findIndex((s) => s.attachment.id === v.attachmentId);
    const current = slides[i];
    if (current === undefined) return null;   // its message was taken back or deleted for you
    const list = chat.media(v.conversation).image;
    const older = v.local === null && list.hasMore && slides.length === list.items.length;
    // A sealed video is saved once it has been opened to play.
    const save = !isSealed(current.attachment) ? `/api/attachments/${current.attachment.id}`
      : current.attachment.kind === 'video' ? (deps.files?.opened(current.attachment) || null)?.url ?? null : pictureSrc(deps.files, current.attachment, false);
    // Only the pictures at hand are asked for: a sealed one is opened whole, in memory.
    const full = (s: Slide, k: number) => {
      if (isSealed(s.attachment) && (s.attachment.kind !== 'image' || Math.abs(k - i) > 1)) return s.attachment.kind === 'image' ? null : false;
      return pictureSrc(deps.files, s.attachment, false);
    };
    const still = (s: Slide, k: number) => {
      if (s.attachment.kind === 'video' && isSealed(s.attachment) && deps.files !== undefined) return sealedVideo(deps.files, s.attachment, chat.appFile, undefined, 'vimg');
      const src = full(s, k);
      if (src === false) return cannotOpen(s.attachment);
      return <><img {...pictureProps(src, s.attachment.name, 'vimg')} loading="lazy" decoding="async"
        width={s.attachment.width ?? undefined} height={s.attachment.height ?? undefined} draggable={false} />{openingWords(src)}</>;
    };
    const who = current.sender.id === chat.myId() ? say.common.you : current.sender.displayName;
    return (
      <dialog class="viewer" aria-label={say.chat.viewer} data-viewer="" data-modal=""
        onClose={closeViewer}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); closeViewer(); }
          else if (e.key === 'ArrowLeft') { e.preventDefault(); void stepViewer(-1); }
          else if (e.key === 'ArrowRight') { e.preventDefault(); void stepViewer(1); }
          else if (current.attachment.kind !== 'video') zoomer.key(e);
        }}>
        <div class="viewer-bar">
          <span data-viewer-count="" aria-live="polite">{i + 1} / {slides.length}{older ? '+' : ''}</span>
          {typeof save === 'string' ? <a class="ib" href={save} download={current.attachment.name} aria-label={say.chat.save} data-viewer-download="">{icons.download()}</a> : null}
          {current.sent ? (
            <>
              <button class="ib" type="button" data-viewer-forward="" aria-label={say.chat.forwardPicture} onClick={() => { closeViewer(); chat.forward(current.attachment); }}>{icons.forward()}</button>
              <button class="ib" type="button" data-viewer-goto="" aria-label={say.chat.goToMessage} onClick={() => { closeViewer(); chat.reveal(current.messageId, v.conversation); }}>{icons.reply()}</button>
            </>) : null}
          <button class="ib" type="button" data-viewer-close="" aria-label={say.common.close} onClick={closeViewer}>{icons.close()}</button>
        </div>
        {i > 0 || older ? <button key="prev" class="ib vprev" type="button" data-viewer-prev="" aria-label={say.chat.previousPicture} onClick={() => void stepViewer(-1)}>{icons.back()}</button> : null}
        {i < slides.length - 1 ? <button key="next" class="ib vnext" type="button" data-viewer-next="" aria-label={say.chat.nextPicture} onClick={() => void stepViewer(1)}>{icons.next()}</button> : null}
        <div key="track" class={`vtrack ${zoomer.zoomed() ? 'zoomed' : ''}`} data-viewer-track="" tabIndex={0} aria-label={say.chat.pictures}
          onScrollEnd={SCROLL_END ? (e) => onViewerSettle(e.currentTarget) : undefined}
          onScroll={SCROLL_END ? undefined : (e) => onViewerScroll(e.currentTarget)}
          onWheel={zoomer.wheel} onPointerDown={zoomer.down} onPointerMove={zoomer.move} onPointerUp={zoomer.up} onPointerCancel={zoomer.up}
          onTouchStart={zoomer.touchStart} onTouchMove={zoomer.touchMove} onTouchEnd={zoomer.touchEnd} onTouchCancel={zoomer.touchEnd}
          onClick={(e) => { if ((e.target as Element).classList.contains('vslide') && !zoomer.zoomed() && !zoomer.dragged()) closeViewer(); }}>
          {slides.map((s, k) => (
            <div key={s.attachment.id} class="vslide" role="group" aria-roledescription={say.chat.pictureRole} aria-label={`${k + 1} / ${slides.length}`} data-viewer-slide={s.attachment.id}>
              {s.attachment.kind === 'video' && !isSealed(s.attachment)
                ? <Playable instead={() => unplayableLink(s.attachment)}>{(watch) => (
                    <video class="vimg" controls playsinline preload="none" src={`/api/attachments/${s.attachment.id}`} poster={`/api/attachments/${s.attachment.id}/thumb`}
                      width={s.attachment.width ?? undefined} height={s.attachment.height ?? undefined} aria-label={say.chat.videoLabel(s.attachment.name, playLength(s.attachment.durationMs))} {...watch} />)}</Playable>
                : still(s, k)}</div>))}
        </div>
        {current.attachment.kind === 'video' ? null : <ZoomControls key="zoom" zoomer={zoomer} />}
        <div key="foot" class="viewer-foot" data-viewer-foot="">
          <div class="vwho"><b>{who}</b><small>{sentAt(current.createdAt)}</small></div>
          {current.body === '' ? null : <p class="vcap" data-viewer-caption="">{chat.words(current.body)}</p>}
        </div>
        {slides.length < 2 ? null : (
          <div key="thumbs" class="vthumbs" data-viewer-thumbs="" role="group" aria-label={say.chat.pictures}>
            {slides.map((s, k) => (
              <button key={s.attachment.id} class="vthumb" type="button" data-viewer-thumb={s.attachment.id} aria-label={`${k + 1} / ${slides.length}`} aria-current={k === i ? 'true' : undefined}
                onClick={() => jumpViewer(s.attachment.id)}>{thumb(s.attachment)}
                {s.attachment.kind === 'video' ? <span class="tray-play" aria-hidden="true">{icons.play()}</span> : null}</button>))}
          </div>)}
      </dialog>
    );
  };

  /** After a draw: moves the strip to the current picture, if it was asked for. */
  function place(): void {
    const track = root.querySelector<HTMLElement>('[data-viewer-track]');
    if (viewer$.value === null || !viewerSync || track === null) return;
    // The strip of small pictures (a computer's) keeps the current one in view.
    root.querySelector<HTMLElement>('[data-viewer-thumbs] [aria-current="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
    if (track.clientWidth <= 0) return;
    const i = slidesOf(viewer$.value).findIndex((s) => s.attachment.id === viewer$.value!.attachmentId);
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
    conversation: (): string | null => viewer$.value?.conversation ?? null,
    /** Its pictures changed (one arrived, left or an older page came): the strip is placed again after the next draw. */
    changed(conversation: string): void { if (viewer$.value?.conversation === conversation) viewerSync = true; },
  };
}
