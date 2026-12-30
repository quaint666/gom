import type { ComponentChildren } from 'preact';
import type { Attachment, ChatEvent, ChatMessage, Conversation, GroupMember, MediaItem } from '../api.js';
import * as icons from '../view/icons.js';
import { cannotOpen, isSealed, pictureProps, pictureSrc } from './picture.js';
import { sealedFile } from './sealedmedia.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { clip, errorText, formatSize } from '../text.js';
import { CLIP, clock, listTime, mergeMedia, playLength } from './model.js';
import type { Page } from './page.js';
import type { SafetyPart } from './safety.js';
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
  appFile(a: Attachment): void;
  /** The viewer's pictures changed under it. */
  picturesChanged(conversation: string): void;
  /** What is inside the panel (`infopane.tsx`). */
  pane(c: Conversation, headed: boolean): ComponentChildren;
  part(c: Conversation): { title: string; back(): void } | null;
  closeInfoPage(): void;
  safety: Pick<SafetyPart, 'view' | 'label'>;
  back(): void;
  note(words: string): void;
}

/** A conversation's information beside the thread or as a phone's page: its pictures and files, pins, mute and disappearing messages. */
export function createDetails(page: Page, chat: DetailsContext) {
  const { api, deps } = page;
  /** What the side panel lists for a conversation, asked of the server a page at a time (not only what the thread has loaded). */
  interface MediaList { items: MediaItem[]; hasMore: boolean; loading: boolean; loaded: boolean }

  const mediaLists = page.held.map<string, Record<'image' | 'file', MediaList>>();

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
    const result = await api.media(id, kind, more ? list.items[list.items.length - 1]?.seq : undefined, to);
    list.loading = false;
    if (result.ok) {
      list.items = mergeMedia(list.items, result.data.items);
      list.hasMore = result.data.hasMore;
      list.loaded = true;
      // Older pictures come in front of the one the viewer shows: the strip is moved so the same picture stays in view.
      if (kind === 'image') chat.picturesChanged(id);
    }
  }

  const thumb = (a: Attachment) => {
    const src = pictureSrc(page.deps.files, a, true);
    return src === false ? icons.file() : <img {...pictureProps(src, '')} alt="" loading="lazy" />;
  };

  /** The pictures and files of the open conversation, in the side panel. A new page comes with "Xem thêm". */
  const media = (id: string) => {
    const { image, file } = mediaOf(id);
    const more = (kind: 'image' | 'file', list: MediaList) => !list.hasMore ? null
      : <button class="btn secondary small" type="button" data-info-more={kind} disabled={list.loading} onClick={() => void loadMedia(id, kind, true)}>{say.common.seeMore}</button>;
    return (
      <>
        {image.items.length === 0 ? null : (
          <>
            <h3>{say.chat.picturesHeading}</h3>
            <div class="info-media" data-info-media="">{image.items.map(({ attachment: a }) => (
              <button key={a.id} class={`pic ${a.kind === 'video' ? 'vtile' : ''}`} type="button" data-info-pic={a.id} aria-label={a.kind === 'video' ? say.chat.videoLabel(a.name, playLength(a.durationMs)) : a.name} onClick={() => chat.view(id, a.id)}>
                {thumb(a)}{a.kind === 'video' ? <span class="tray-play" aria-hidden="true">{icons.play()}</span> : null}</button>))}</div>
            {more('image', image)}
          </>)}
        {file.items.length === 0 ? null : (
          <>
            <h3>{say.chat.filesHeading}</h3>
            <ul class="info-list" data-info-files="">{file.items.map(({ attachment: a }) => <li key={a.id}>{isSealed(a) ? page.deps.files === undefined ? cannotOpen(a) : sealedFile(page.deps.files, a, chat.appFile) : <a class="filecard" href={`/api/attachments/${a.id}`} download={a.name}>{icons.file()}<span class="fi"><b>{a.name}</b><small>{formatSize(a.size)}</small></span></a>}</li>)}</ul>
            {more('file', file)}
          </>)}
      </>
    );
  };

  /**
   * The panel beside a thread: who it is, ways to find things in it, what is pinned, and who is in a group. As a phone's page
   * (`page`) it also ends with what the list's menu offers for the conversation.
   */
  const panelBody = (c: Conversation, t: Thread, page: boolean) => {
    paneNow = { t, page };
    return <aside class="info" aria-label={say.chat.info} data-info-panel="">{chat.pane(c, !page)}</aside>;
  };
  const infoPanel = (c: Conversation, t: Thread) => panelBody(c, t, false);

  /** What the panel is drawing now (the group pane asks for the thread's pins and whether this is a phone's page). */
  let paneNow: { t: Thread; page: boolean } | null = null;

  /** Search in the conversation, mute and its colours, with how long a mute lasts. */
  const infoActions = (c: Conversation) => (
    <>
      <div class="info-actions">
        <button class="btn secondary small" type="button" data-info-search="" aria-label={say.chat.searchMessages} title={say.chat.searchMessages} onClick={() => { if (paneNow?.page) chat.closeInfoPage(); chat.search(); }}>{icons.search()}<span class="lbl">{say.chat.searchMessages}</span></button>
        <button class="btn secondary small" type="button" data-info-mute="" aria-label={chat.isMuted(c) ? say.common.unmute : say.common.mute} title={chat.isMuted(c) ? say.common.unmute : say.common.mute} onClick={() => chat.bell(c)}>{chat.isMuted(c) ? icons.bellOff() : icons.bell()}<span class="lbl">{chat.isMuted(c) ? say.common.unmute : say.common.mute}</span></button>
        {c.kind === 'announce' ? null : <button class="btn secondary small" type="button" data-info-look="" aria-label={say.chat.look} title={say.chat.look} onClick={() => chat.look(c)}>{icons.palette()}<span class="lbl">{say.chat.look}</span></button>}
      </div>
      {chat.isMuted(c) && c.mutedUntil ? <p class="hint" data-muted-until="">{say.chat.mutedUntil(clock(c.mutedUntil))}</p> : null}
    </>
  );

  const infoPins = () => (paneNow?.t.pins.length ?? 0) === 0 ? null : (
    <>
      <h3>{say.chat.pinned}</h3>
      <ul class="info-list">{paneNow!.t.pins.map((p) => <li key={p.id}><button type="button" class="result" data-info-pin={p.id} onClick={() => chat.reveal(p)}>
        <b>{p.sender.id === chat.myId() ? say.common.you : p.sender.displayName}</b><small>{listTime(p.createdAt, deps.now())}</small>
        <span>{clip(p.body, CLIP.pin)}</span></button></li>)}</ul>
    </>
  );

  /** In a one-to-one chat either person may set it (the server checks they are still friends); in a group, the leader and the deputies. */
  const maySetDisappear = (c: Conversation): boolean => c.kind === 'direct'
    ? c.peer !== null && c.peer.deleted !== true
    : (chat.members(c.id) ?? []).some((m) => m.isMe && (m.role === 'leader' || m.role === 'deputy'));

  /**
   * Disappearing messages, a page of its own in the information panel: what it does and what it cannot reach, said in the open (a
   * warning that hides behind an icon is not read), then the lengths as buttons for those who may set it, else what it is now.
   */
  const disappearRow = (c: Conversation) => {
    const now = c.disappearSeconds ?? null;
    const name = (s: number | null) => s === null ? say.chat.disappearOffChoice : say.chat.lasts(s);
    return (
      <div class="info-setting disappear-page" data-info-disappear="">
        <p class="warn-note" data-disappear-note="" role="note">{icons.info()}<span>{say.chat.disappearNote}</span></p>
        {maySetDisappear(c) ? (
          <fieldset class="choices" data-disappear-choices="">
            <legend class="sr-only">{say.chat.disappear}</legend>
            {[null, ...limits().disappearChoices].map((s) => (
              <div key={s ?? 'off'} class="choice"><input type="radio" name="disappear" id={`disappear-${s ?? 'off'}`} value={s ?? ''} checked={s === now}
                onChange={() => void setDisappear(c, s === null ? '' : String(s))} /><label for={`disappear-${s ?? 'off'}`}>{name(s)}</label></div>))}
          </fieldset>
        ) : <><p class="hint">{say.chat.disappearNow}</p><b data-disappear-now="">{name(now)}</b></>}
      </div>
    );
  };

  async function setDisappear(c: Conversation, value: string): Promise<void> {
    const seconds = value === '' ? null : Number(value);
    const before = c.disappearSeconds ?? null;
    c.disappearSeconds = seconds;   // the line in the conversation and the list follow from the server
    const result = await api.setDisappear(c.id, seconds);
    if (!result.ok) { c.disappearSeconds = before; chat.note(errorText(result)); }
  }

  /** A phone: the information as a page over the thread, with a way back. */
  const infoSheet = (c: Conversation, t: Thread) => {
    // One header: the page's, or, with a part of it open, that part's (UX-37).
    const part = chat.part(c);
    return (
      <div class="info-sheet" data-info-page="">
        <header class="th-head">{part === null
          ? <button key="close" class="ib back keep" type="button" aria-label={say.common.back} data-info-page-close="" onClick={chat.back}>{icons.back()}</button>
          : <button key="part" class="ib back keep" type="button" aria-label={say.common.back} data-group-sub-back="" onClick={part.back}>{icons.back()}</button>}
          <b>{part?.title ?? say.chat.infoTitle}</b></header>
        {panelBody(c, t, true)}
      </div>
    );
  };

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
    safety: (c: Conversation) => chat.safety.view(c),
    safetyLabel: (c: Conversation) => chat.safety.label(c.id),
    peerLine,
    lists: mediaOf,
    /** Every upload the panel's lists hold, in any conversation. */
    held: () => [...mediaLists.values()].flatMap((m) => [...m.image.items, ...m.file.items].map((i) => i.attachment)),
    load: loadMedia,
    follow,
    removed(conversation: string, message: string): void {
      const lists = mediaLists.get(conversation);
      if (lists !== undefined) for (const k of ['image', 'file'] as const) lists[k].items = lists[k].items.filter((i) => i.messageId !== message);
    },
    forget(conversation: string): void { mediaLists.delete(conversation); },
  };
}
