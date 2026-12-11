import { html, nothing, type TemplateResult } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import type { Attachment, CallLine, ChatMessage, Conversation, GroupMember, Reply, User } from '../api.js';
import { isAppFile } from '../appfiles.js';
import { onlyEmoji } from '../emoji.js';
import * as icons from '../icons.js';
import { linkify } from '../linkify.js';
import { menuPoint } from '../menu.js';
import { say } from '../say.js';
import { avatar } from '../ui.js';
import { isCustomSticker, stickerName, stickerUrl } from '../stickers.js';
import { errorText, formatSize } from '../text.js';
import { audioCard } from './audio.js';
import type { createGestures } from './gestures.js';
import { callLength, callTitle, clock, missedByMe, noticeText, playLength, type Shown, type ThreadItem } from './model.js';
import type { Page } from './page.js';
import type { Thread } from './store.js';

/** The line under the newest message when it has been read: who read it (their pictures), and the words. */
export interface SeenMark { text: string; readers: Array<{ id: string; name: string; picture: string | null | undefined }> }

/** How many readers' pictures the line shows (a group's others are in the words). */
const SEEN_FACES = 3;

/** The mark on your own message: sent or delivered, none otherwise. Seen is not a mark on a message but the line under the last one (see `seenText`). */
export type Tick = 'sent' | 'delivered' | null;

/** What a message on screen can ask of the page. */
export interface MessagesContext {
  me(): User | null;
  chat(conversation: string): Conversation | undefined;
  members(conversation: string): GroupMember[] | undefined;
  avatar(conversation: string, userId: string, name: string): TemplateResult;
  recalled(mine: boolean, name: string | null): string;
  marked(message: string): boolean;
  fresh(message: string): boolean;
  mentionsMe(m: ChatMessage): boolean;
  menuIsFor(message: string): boolean;
  toggleMenu(message: string, at: { x: number; y: number }): void;
  reply(m: Shown): void;
  reveal(message: string, conversation: string): void;
  person(userId: string): void;
  /** A sticker of someone's own making was tapped: its pack opens. */
  pack(code: string, message: string, conversation: string): void;
  /** A sticker whose picture is gone (its pack was removed), and one found to be. */
  stickerGone(code: string): boolean;
  markStickerGone(code: string): void;
  view(conversation: string, attachment: string, local: string | null): void;
  appFile(a: Attachment): void;
  retry(conversation: string, clientId: string): void;
  discard(conversation: string, clientId: string): void;
  chips(m: Shown): unknown;
  gestures: ReturnType<typeof createGestures>;
}

/** Where a click happened; the keyboard (no pointer) gets the button's own corner. */
function pointAt(e: MouseEvent): { x: number; y: number } {
  if (e.clientX !== 0 || e.clientY !== 0) return { x: e.clientX, y: e.clientY };
  const r = (e.currentTarget as HTMLElement | null)?.getBoundingClientRect();
  return { x: r?.left ?? 0, y: r?.bottom ?? 0 };
}

/** The messages of a thread as they are drawn: bubbles, what they carry, calls, days and notices. */
export function createMessages(page: Page, chat: MessagesContext) {
  const { deps, update } = page;
  /** What a quote or the reply bar says of a message: its words, or with none, what it carried. */
  const quoted = (r: Reply) => r.snippet !== '' && r.snippet !== null ? r.snippet
    : r.attachment === 'image' ? say.common.picture : r.attachment === 'video' ? say.common.video : r.attachment === 'file' ? say.common.file : '';

  /** What stands above an answer: who wrote the message it answers and the start of it, or that it is no longer there to see. A tap goes to
   * the answered message, as search does. */
  const quote = (r: Reply, conversationId: string) => r.sender === null || r.snippet === null
    ? html`<div class="quote" data-quote=${r.id}><span class="gone">${say.chat.quoteGone}</span></div>`
    : html`<button class="quote" type="button" data-quote=${r.id} aria-label=${say.chat.goToMessage}
        @click=${(e: MouseEvent) => { e.stopPropagation(); chat.reveal(r.id, conversationId); }}><b>${r.sender.id === chat.me()?.id ? say.common.you : r.sender.displayName}</b>${r.sticker
        ? html`<span class="q-stk"><img src=${stickerUrl(r.sticker)} alt="">${say.common.sticker}</span>` : html`<span>${quoted(r)}</span>`}</button>`;

  /** The words of a message, with every http or https address made into a link that opens in a new tab and tells that site nothing about this one. */
  const words = (body: string, m?: ChatMessage) => linkify(body).flatMap((p) => 'url' in p
    ? [html`<a class="ext" href=${p.url} target="_blank" rel="noopener noreferrer nofollow">${p.text}</a>`] : m === undefined ? [p.text] : withMentions(p.text, m));

  /**
   * The names a message mentions as they are written ("@" and the member's name now; a member who has left, or changed their name since,
   * is plain words): "@all" and each member named, with who it is. Yours, and "@all", are lit; someone else's is a name that opens their card.
   */
  function mentionTargets(m: ChatMessage): Map<string, { id: string | null; lit: boolean }> {
    const out = new Map<string, { id: string | null; lit: boolean }>();
    if (m.mentionsAll === true) out.set('@all', { id: null, lit: true });
    for (const id of m.mentions ?? []) {
      const me = chat.me();
      const name = id === me?.id ? me.displayName : chat.members(m.conversationId)?.find((p) => p.id === id)?.displayName;
      if (name !== undefined) out.set(`@${name}`.toLowerCase(), { id, lit: id === me?.id });
    }
    return out;
  }

  /** A run of words cut where it names someone: not run into the word before or after, as the server counts them. */
  function withMentions(text: string, m: ChatMessage): Array<string | TemplateResult> {
    const targets = mentionTargets(m);
    if (targets.size === 0) return [text];
    const names = [...targets.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${names.join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
    const out: Array<string | TemplateResult> = [];
    let from = 0;
    for (const hit of text.matchAll(pattern)) {
      const target = targets.get(hit[0].toLowerCase());
      if (target === undefined) continue;
      if (hit.index > from) out.push(text.slice(from, hit.index));
      out.push(target.lit || target.id === null ? html`<span class="mention lit" data-mention-me>${hit[0]}</span>`
        : html`<button class="mention other" type="button" data-mention=${target.id} @click=${(e: Event) => { e.stopPropagation(); chat.person(target.id!); }}>${hit[0]}</button>`);
      from = hit.index + hit[0].length;
    }
    if (from < text.length) out.push(text.slice(from));
    return out;
  }

  /** Moving pictures someone paused or played here; any other plays, unless the device asks for less motion. */
  const movingChoice = new Map<string, boolean>();

  const lessMotion = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const isMoving = (id: string): boolean => movingChoice.get(id) ?? !lessMotion();

  /** A picture's or video's own size, for the CSS to give it its place before it has loaded (the page may set no style attribute). */
  const reserve = (el: Element | undefined, a: Attachment) => {
    if (!(el instanceof HTMLElement) || !a.width || !a.height) return;
    el.style.setProperty('--w', `${a.width}px`);
    el.style.setProperty('--r', String(a.width / a.height));
  };

  /**
   * A GIF in a message: the moving picture while it plays, its still first frame while paused. Anything that moves by itself for more
   * than a few seconds needs a way to stop it, so it always has its own pause button beside the one that opens the viewer.
   */
  const movingPicture = (a: Attachment, i: number, of: number, open: () => void): TemplateResult => {
    const moving = isMoving(a.id);
    return html`
      <div class="pic moving" data-moving=${a.id}>
        <button class="pic-open" type="button" data-pic=${a.id} aria-label=${say.chat.viewPicture(i + 1, of)} @click=${open}>
          <img src=${moving ? `/api/attachments/${a.id}` : `/api/attachments/${a.id}/thumb`} alt=${a.name} decoding="async" width=${a.width ?? nothing} height=${a.height ?? nothing} ${ref((el) => reserve(el, a))}></button>
        <button class="moving-toggle" type="button" data-moving-toggle aria-label=${moving ? say.chat.pauseMoving : say.chat.playMoving}
          @click=${() => { movingChoice.set(a.id, !moving); update(); }}>${moving ? icons.pause() : icons.play()}<span aria-hidden="true">GIF</span></button>
      </div>`;
  };

  /** Videos that this browser could not play: shown as a card to download instead. */
  const unplayable = new Set<string>();

  /**
   * A video in its message: the browser's own player, with its still picture (when its sender's device made one) and how long it is.
   * Only its first moments are fetched before it is played, which also gives a picture to one without a still. One this browser
   * cannot play becomes a download.
   */
  const videoView = (a: Attachment): TemplateResult => unplayable.has(a.id)
    ? html`<a class="filecard" href=${`/api/attachments/${a.id}`} download=${a.name} data-video-download=${a.id}>${icons.film()}
        <span class="fi"><b>${a.name}</b><small>${say.chat.videoCannotPlay}</small></span>${icons.download()}</a>`
    : html`<div class="vid" data-video=${a.id}>
        <video controls playsinline preload="metadata" src=${`/api/attachments/${a.id}`} poster=${`/api/attachments/${a.id}/thumb`}
          width=${a.width ?? nothing} height=${a.height ?? nothing} aria-label=${say.chat.videoLabel(a.name, playLength(a.durationMs))} ${ref((el) => reserve(el, a))}
          @error=${() => { unplayable.add(a.id); update(); }}></video>
        ${a.durationMs ? html`<span class="vid-len" aria-hidden="true">${playLength(a.durationMs)}</span>` : nothing}</div>`;

  /** The pictures of a message as a grid, then its videos, then its files as cards. */
  /**
   * The sticker of a message: Gom's own is a picture; one made by someone is a button that opens its pack, and where its pack was removed
   * the picture is not there and the words say so.
   */
  const stickerOf = (m: ChatMessage, code: string) => {
    const picture = html`<img class="stk" data-sticker=${code} src=${stickerUrl(code)} alt=${say.common.stickerNamed(stickerName(code))} width="120" height="120" draggable="false"
      @error=${() => { if (isCustomSticker(code)) chat.markStickerGone(code); }}>`;
    if (!isCustomSticker(code)) return picture;
    if (chat.stickerGone(code)) return html`<span class="txt gone" data-sticker-gone>${say.stickers.removed}</span>`;
    return html`<button class="stk-btn" type="button" data-open-pack aria-label=${say.stickers.viewPack} @click=${(e: MouseEvent) => { e.stopPropagation(); chat.pack(code, m.id, m.conversationId); }}>${picture}</button>`;
  };

  const attachmentsOf = (m: ChatMessage): TemplateResult | typeof nothing => {
    const all = m.attachments ?? [];
    if (all.length === 0) return nothing;
    const pictures = all.filter((a) => a.kind === 'image');
    const videos = all.filter((a) => a.kind === 'video');
    const files = all.filter((a) => a.kind === 'file');
    return html`
      ${pictures.length === 0 ? nothing : html`<div class=${`pics n${Math.min(pictures.length, 5)}`} data-pics>${pictures.map((a, i) => a.removed
        // Trimmed by the owner: the place stays, saying so; nothing to open.
        ? html`<div class="pic removed" data-pic-removed=${a.id}><span>${say.chat.pictureGone}</span></div>`
        : a.animated ? movingPicture(a, i, pictures.length, () => chat.view(m.conversationId, a.id, m.seq > 0 ? null : m.id))
        : html`
        <button class="pic" type="button" data-pic=${a.id} aria-label=${say.chat.viewPicture(i + 1, pictures.length)} @click=${() => chat.view(m.conversationId, a.id, m.seq > 0 ? null : m.id)}>
          <img src=${`/api/attachments/${a.id}/thumb`} alt=${a.name} loading="lazy" decoding="async" width=${a.width ?? nothing} height=${a.height ?? nothing} ${ref((el) => reserve(el, a))}></button>`)}</div>`}
      ${videos.map((a) => a.removed
        ? html`<div class="pic removed vid" data-video-removed=${a.id}><span>${say.chat.videoGone}</span></div>`
        : videoView(a))}
      ${files.map((a) => a.removed
        ? html`<div class="filecard removed" data-file-removed=${a.id}>${icons.file()}<span class="fi"><b>${say.chat.fileGone}</b><small>${a.name}</small></span></div>`
        : a.audio === true ? audioCard(a)
        : isAppFile(a.name) ? html`
        <a class="filecard" href=${`/api/attachments/${a.id}`} download=${a.name} data-file=${a.id} data-app-file
          @click=${(e: MouseEvent) => { e.preventDefault(); chat.appFile(a); }}>${icons.file()}
          <span class="fi"><b>${a.name}</b><small>${formatSize(a.size)}</small></span>${icons.download()}</a>
        <p class="appwarn" data-app-file-warning>${icons.alert()}<span>${say.chat.appFileWarning}</span></p>`
        : html`
        <a class="filecard" href=${`/api/attachments/${a.id}`} download=${a.name} data-file=${a.id}>${icons.file()}
          <span class="fi"><b>${a.name}</b><small>${formatSize(a.size)}</small></span>${icons.download()}</a>`)}`;
  };

  const bubble = (item: Extract<ThreadItem, { kind: 'msg' }>, group: boolean, seen: SeenMark | null, tick: Tick): TemplateResult => {
    const m = item.msg;
    const others = group && !item.mine;
    const classes = `mrow ${item.mine ? 'out' : 'in'} ${item.first ? 'first' : ''} ${item.last ? 'last' : ''} ${m.deleted ? 'recalled' : ''} ${m.sticker && !m.deleted ? 'sticker' : ''} ${!m.deleted && !m.sticker && !m.reply && !m.attachments?.length && onlyEmoji(m.body) ? 'jumbo' : ''} ${chat.marked(m.id) ? 'found' : ''} ${chat.fresh(m.id) ? 'fresh' : ''} ${chat.mentionsMe(m) ? 'mentioned' : ''}`;
    // A message that has arrived has a menu (answer, copy, and for your own, take back): not one still on its way, nor one taken back.
    const hasMenu = m.state === undefined && m.deleted !== true;
    const answerable = hasMenu && chat.chat(m.conversationId)?.kind !== 'announce';   // nobody answers a message in the announcements
    // A phone: a round arrow that comes in beside the message as it is dragged (see swipeMove).
    const swipeIcon = answerable && deps.coarsePointer() ? html`<span class="swipe-ico" aria-hidden="true">${icons.reply()}</span>` : nothing;
    const tools = hasMenu ? html`
      <div class="tools" role="group" aria-label=${say.chat.messageOptions}>
        ${answerable ? html`<button class="ib small" type="button" data-quick-reply aria-label=${say.chat.reply} @click=${() => chat.reply(m)}>${icons.reply()}</button>` : nothing}
        <button class="ib small menu-btn" type="button" data-menu aria-label=${say.chat.messageOptions} aria-haspopup="menu" aria-expanded=${chat.menuIsFor(m.id) ? 'true' : 'false'}
          @click=${(e: MouseEvent) => chat.toggleMenu(m.id, item.mine ? menuPoint(e) : pointAt(e))}>${icons.more()}</button>
      </div>` : nothing;
    // The time shows on the last message of a run; the others show it when held over (title) and to a screen reader.
    const sending = m.state === 'sending' || m.state === 'queued';
    const showTime = item.last || sending || m.editedAt !== undefined && m.editedAt !== null && !m.deleted;
    return html`
      <div class=${classes} data-msg=${m.id} data-state=${m.state ?? 'sent'}>
        ${swipeIcon}
        ${item.mine ? tools : nothing}
        ${others ? (item.last ? html`<button class="av-btn" type="button" data-avatar=${m.sender.id} aria-label=${m.sender.displayName} @click=${() => chat.person(m.sender.id)}>${chat.avatar(m.conversationId, m.sender.id, m.sender.displayName)}</button>` : html`<div class="sp"></div>`) : nothing}
        <div class="bcol">
        <div class="bub" title=${clock(m.createdAt)} @contextmenu=${(e: MouseEvent) => chat.gestures.context(e, m, hasMenu)} @pointerdown=${(e: PointerEvent) => { chat.gestures.pressStart(e, m, hasMenu); chat.gestures.swipeStart(e, m, item.mine, answerable); }}
          @pointermove=${(e: PointerEvent) => { chat.gestures.pressMove(e); chat.gestures.swipeMove(e); }} @pointerup=${(e: PointerEvent) => { chat.gestures.swipeEnd(true); chat.gestures.tapEnd(e, m); chat.gestures.pressEnd(); }}
          @pointercancel=${() => { chat.gestures.swipeEnd(false); chat.gestures.pressEnd(); }} @pointerleave=${chat.gestures.pressEnd}>${others && item.first ? html`<button class="sender" type="button" data-sender=${m.sender.id} @click=${(e: MouseEvent) => { e.stopPropagation(); chat.person(m.sender.id); }}>${m.sender.displayName}</button>` : nothing}${m.deleted ? html`<span class="txt gone">${chat.recalled(item.mine, others ? m.sender.displayName : null)}</span>` : html`${m.reply ? quote(m.reply, m.conversationId) : nothing}${m.sticker ? stickerOf(m, m.sticker) : nothing}${attachmentsOf(m)}${m.body === '' ? nothing : html`<span class="txt">${words(m.body, m)}</span>`}`}
          ${showTime ? html`<span class="ts">${m.editedAt && !m.deleted ? html`<span class="edited">${say.chat.edited}</span>` : nothing}${sending ? html`<span class="sending" role="img" aria-label=${m.state === 'sending' ? say.chat.sending : say.chat.waiting}>${icons.clock()}</span>` : clock(m.createdAt)}${tick === null ? nothing : html` <span class=${`tick t-${tick}`} role="img" aria-label=${tick === 'delivered' ? say.chat.delivered : say.chat.sent}>${tick === 'sent' ? icons.check() : icons.checks()}</span>`}</span>` : html`<span class="sr-only">${clock(m.createdAt)}</span>`}</div>
        ${chat.chips(m)}
        </div>
        ${!item.mine ? tools : nothing}
      </div>
      ${seen === null ? nothing : html`<div class="seen" data-seen><span class="seen-faces" data-seen-faces>${seen.readers.slice(0, SEEN_FACES).map((r) => html`<span class="seen-face" data-seen-reader=${r.id}>${avatar(r.name, true, false, r.picture)}</span>`)}</span><span>${seen.text}</span></div>`}
      ${m.state === 'queued' ? html`<div class="queued-note">${m.error?.error === 'network' || m.error === undefined ? say.chat.willSendOnline : say.chat.willRetry}</div>` : nothing}
      ${m.state === 'failed' ? html`
        <div class="failed" role="alert">${icons.alert()}<span>${m.error ? errorText(m.error) : say.chat.notSent}</span>
          <button class="btn secondary small" type="button" data-retry @click=${() => chat.retry(m.conversationId, m.clientId)}>${say.chat.resend}</button>
          <button class="btn secondary small" type="button" data-discard @click=${() => chat.discard(m.conversationId, m.clientId)}>${say.chat.discard}</button></div>` : nothing}`;
  };

  /** Whether this chat can be called from here: calls ready here, and a one-to-one chat with a friend (their ID is there only then). */
  const callable = (c: Conversation | undefined): c is Conversation =>
    deps.calls?.ready() === true && c?.kind === 'direct' && c.peer !== null && !c.peer.deleted && c.peer.gomId !== null;

  const callIn = (c: Conversation, video = false) => {
    void deps.calls?.start(c.id, { name: c.title ?? c.peer?.displayName ?? '', avatar: c.peer?.avatar }, video && deps.calls.video());
  };

  /** A call's line (mockup 29): a card on the side of whoever called, worded for the reader, a missed one in red with "Gọi lại". */
  const callCard = (m: Shown, call: CallLine) => {
    const me = chat.me();
    const mine = call.callerId === me?.id;
    const missed = missedByMe(call, me?.id ?? '');
    const c = chat.chat(m.conversationId);
    return html`<div class="call-row ${mine ? 'out' : 'in'}" data-call-line=${m.id} data-outcome=${call.outcome}>
      <div class="call-card ${missed ? 'missed' : ''}">
        <span class="call-i">${call.video ? icons.videoCam() : icons.call()}</span>
        <span class="call-t"><b>${callTitle(call, me?.id ?? '')}</b>
          <small>${mine ? icons.callOut() : icons.callIn()}<span class="sr-only">${mine ? say.calls.outgoing : say.calls.incoming}</span>${call.outcome === 'completed' ? `${callLength(call.seconds)} · ` : ''}${clock(call.startedAt)}</small></span>
        ${missed && callable(c) ? html`<button class="call-back" type="button" data-call-back @click=${() => callIn(c, call.video)}>${say.calls.callBack}</button>` : nothing}
      </div></div>`;
  };

  const threadItem = (item: ThreadItem, group: boolean, seenText: (msg: Shown) => SeenMark | null, tick: (msg: Shown) => Tick) => {
    if (item.kind === 'day') return html`<div class="day">${item.label}</div>`;
    if (item.kind === 'new') return html`<div class="newdiv"><span>${say.chat.newMessages(item.count)}</span></div>`;
    if (item.kind === 'notice' && item.msg.notice?.call) return callCard(item.msg, item.msg.notice.call);
    if (item.kind === 'notice') return html`<div class="notice-row" data-notice=${item.msg.id} role="status"><span>${noticeText(item.msg, chat.me()?.id ?? '')}</span></div>`;
    return bubble(item, group, seenText(item.msg), tick(item.msg));
  };

  /**
   * The mark on your own message: one check once the server has it, two once it has reached a device of everyone else, and then, once
   * they have all seen it (and you share your reading), seen. Nothing for what is not yours.
   */
  function tickOf(t: Thread, c: Conversation | undefined): (msg: Shown) => Tick {
    const others = c?.kind === 'group' ? Math.max(1, (c.memberCount ?? 2) - 1) : 1;
    return (msg) => {
      if (msg.sender.id !== chat.me()?.id || msg.state !== undefined || msg.deleted === true || msg.notice) return null;
      const readers = t.reads.enabled ? [...t.reads.seqs].filter(([, seq]) => seq >= msg.seq).map(([id]) => id) : [];
      // Someone seen reading it has it, whether or not their device's word of it has come.
      const have = new Set([...readers, ...[...t.delivered].filter(([, seq]) => seq >= msg.seq).map(([id]) => id)]);
      return have.size >= others ? 'delivered' : 'sent';
    };
  }

  /**
   * "Seen", once, under the newest message of the conversation, and only when that message is yours (not taken back, nothing of yours
   * still being sent after it), you share your reading, and someone has read up to it. The mark is the reader's own picture (H, as
   * Messenger does it): in a chat of two theirs and "Đã xem", in a group the first few readers' and "Đã xem bởi 2".
   */
  function seenText(t: Thread, group: boolean): (msg: Shown) => SeenMark | null {
    const last = [...t.messages].reverse().find((m) => !m.notice);
    const mine = last !== undefined && last.sender.id === chat.me()?.id && last.deleted !== true && t.pending.length === 0;
    const readerIds = mine && t.reads.enabled ? [...t.reads.seqs].filter(([id, seq]) => seq >= last.seq && id !== chat.me()?.id).map(([id]) => id) : [];
    if (!mine || readerIds.length === 0) return () => null;
    const c = chat.chat(last.conversationId);
    const readers = readerIds.map((id) => {
      const member = group ? chat.members(last.conversationId)?.find((m) => m.id === id) : undefined;
      return c?.peer?.id === id ? { id, name: c.peer.displayName, picture: c.peer.avatar } : { id, name: member?.displayName ?? '?', picture: member?.avatar };
    });
    const mark: SeenMark = { text: group ? say.chat.seenBy(readerIds.length) : say.chat.seen, readers };
    return (msg) => msg.id === last.id ? mark : null;
  }

  return { item: threadItem, words, quoted, tickOf, seenText, callable, callIn };
}
