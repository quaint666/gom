import { html, nothing, render, type TemplateResult } from 'lit-html';
import { live as liveValue } from 'lit-html/directives/live.js';
import { repeat } from 'lit-html/directives/repeat.js';
import type { Pusher } from '../push.js';
import type { Api, Attachment, ChatEvent, ChatMessage, Conversation, Failure, GroupMember, Person, Reply, User } from '../api.js';
import { CLIP, avatarTone, buildThread, callPreview, initials, listTime, mergeMessages, missedByMe, playLength, type Shown } from '../chat/model.js';
import type { LiveControl, LiveHandlers } from '../chat/live.js';
import * as icons from '../icons.js';
import { endsHold, forgetHold, menuItem, menuPoint, placeMenu as placeMenuAt, pressOnShade } from '../menu.js';
import { createInfoPane } from '../chat/infopane.js';
import { createFriendNotices } from '../chat/friendnotices.js';
import { createMentions } from '../chat/mentions.js';
import { createTyping } from '../chat/typing.js';
import { createViewer } from '../chat/viewer.js';
import { createReceipts } from '../chat/receipts.js';
import { createDetails } from '../chat/details.js';
import { createMessages } from '../chat/messages.js';
import { createChoices } from '../chat/choices.js';
import { createGestures } from '../chat/gestures.js';
import { EMOJI, HEART, createReactions } from '../chat/reactions.js';
import { createListMenu } from '../chat/listmenu.js';
import { createListFilter } from '../chat/listfilter.js';
import { cardsDrag } from '../chat/cardsdrag.js';
import { createOutbox } from '../chat/outbox.js';
import type { Thread } from '../chat/store.js';
import { trimmedToNewest } from '../chat/trim.js';
import { createTray, isVideoFile, type PreparedVideo } from '../chat/tray.js';
import { createForward } from '../chat/forward.js';
import { createPersonCard } from '../chat/personcard.js';
import { createStickerPack } from '../chat/stickerpack.js';
import { createSearch } from '../chat/search.js';
import { createVoiceBar } from '../chat/voicebar.js';
import type { Page } from '../chat/page.js';
import { createPicker } from '../chat/picker.js';
import { createPushOffer } from '../chat/pushoffer.js';
import { noteText } from '../chat/desktopnotes.js';
import type { Desktop } from '../desktop.js';
import { dismissMenu, leaveInfo, leaveSheet, slideThread } from '../motion.js';
import { avatarUrl, errorBox, outside, tabBar } from '../ui.js';
import { matches } from '../search.js';
import { clip } from '../text.js';
import { storedPattern } from '../theme.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { mountWaiting } from './waiting.js';
import { rememberSticker } from '../stickers.js';
import type { Calls } from '../calls/call.js';
import type { AppShare } from '../app.js';
import { rememberAppCalls } from '../calls/here.js';
import type { Recording } from '../voice.js';

/** Everything the page takes from its surroundings, so a test can stand in for each. */
export interface ChatDeps {
  live(handlers: LiveHandlers): LiveControl;
  nav: { path(): string; push(path: string): void; replace(path: string): void; back(): void; onPop(callback: () => void): void };
  now(): Date;
  newId(): string;
  /** A phone or tablet: Enter makes a new line there, because the send button is for sending. */
  coarsePointer(): boolean;
  visible(): boolean;
  /** The desktop app, when this page is in one: notifications and the badge come from here, since a desktop window has no push service. */
  desktop?: Pick<Desktop, 'notify' | 'unread' | 'onOpen' | 'settings'>;
  timer: { set(fn: () => void, ms: number): number; clear(id: number): void };
  /** Messages written but not yet delivered, kept for this person across a reload. */
  outbox(gomId: string): { load(): OutboxItem[]; save(items: OutboxItem[]): void };
  /** Words typed in a conversation's message field and not sent yet, kept across a reload of this tab (not after it is closed). */
  drafts?(gomId: string): { load(conversation: string): string; save(conversation: string, text: string): void };
  /** Hands over a question the update watcher asks before reloading by itself: true while a reload would lose something. */
  holdReload?(busy: () => boolean): void;
  /** Closes this device's notifications of a conversation once it is on screen. */
  clearNotifications?(conversation: string): void;
  /** The Android app is told which conversation is on screen and looked at (none: null), so it announces no message of it. */
  viewing?(conversation: string | null): void;
  /** This device's notifications, for the one-time "turn them on" banner. */
  pusher?: Pusher;
  /** In the Android app: hands over each picture or GIF the keyboard puts into a text field (Gboard's GIF button). */
  keyboardImages?(callback: (file: File) => void): void;
  /**
   * Makes a picked video smaller on this device (`onProgress` from 0 to 1); null when this device cannot. Loaded only when a video
   * is picked. Without it every video goes as it is.
   */
  prepareVideo?(file: File, onProgress: (fraction: number) => void, maxBytes: number): Promise<PreparedVideo | null>;
  /** In the Android app: what another app shared into Gom. `ready` is said once the list is drawn; `done` once the app may delete its copies. */
  shares?: { onShare(callback: (share: AppShare) => void): void; ready(): void; done(): void };
  /** Records a voice message from the microphone (`voice.ts`); without it there is no microphone button. */
  recordVoice?(): Promise<Recording | 'denied' | 'unsupported'>;
  /** Voice calls: the page's own, or the Android app's; offered only when they are ready. */
  calls?: Calls;
}

export interface OutboxItem { conversation: string; clientId: string; body: string; createdAt: string; replyTo?: Reply; attachments?: Attachment[]; sticker?: string; mentions?: string[]; failed?: Failure }

/** How long to wait before asking again after the server said "slow down". */
const SLOW_RETRY_MS = 1000;
const COPY_NOTE_MS = 2000;
export { isVideoFile, playLength, type PreparedVideo };

const CONVERSATION_PATH = /^\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
/** How long the microphone ignores a tap after the send button was in its place. */
const MIC_AFTER_SEND_MS = 500;
const GAP_NEAR_BOTTOM_PX = 80;

/** The signed-in start page: the list of conversations and, beside it (or instead of it on a phone), the open thread. */
export function mountChat(root: HTMLElement, api: Api, go: (path: string) => void, deps: ChatDeps): void {
  forgetHold();
  let me: User | null = null;
  let chats: Conversation[] | null = null;
  let openId: string | null = idFromPath();
  /** How tall the message list was when last drawn (the keyboard shortening the window is told from it). */
  let msgsHeight = 0;
  const threads = new Map<string, Thread>();
  let error: Failure | null = null;
  let notice = '';
  let offline = false;
  let drafts: ReturnType<NonNullable<ChatDeps['drafts']>> | null = null;
  let live: LiveControl | null = null;
  let scrollAnchor: number | null = null;
  /** `at` is where it was asked for (the pointer or the button), so a mouse gets it there; a finger always gets the sheet at the bottom. */
  let menu: { id: string; confirming: boolean; hide?: boolean; at?: { x: number; y: number } } | null = null;
  /** The search bar of the open conversation: what was asked, and what came back (null while waiting for the first answer). */
  /** Messages that just arrived from someone else in the open chat: they rise in once, and are forgotten a moment later. */
  const fresh = new Set<string>();
  /** The "+" beside the message field: its two choices, pictures and videos or a file, in a small menu. */
  let attachOpen = false;
  const closeAttach = (): void => { attachOpen = false; update(); };
  /** The info panel beside a thread (its open or closed state is remembered on this device). */
  let infoOpen = ((): boolean => { try { return localStorage.getItem('gom-info') === '1'; } catch { return false; } })();
  /** A phone: the conversation's information shown as its own page (never remembered), and its "clear" question. */
  let infoPage = false;
  /** Contacts' "Thông tin nhóm" arrives as `/c/<id>?card=1`: the group's card opens once the list says it is a group. */
  let wantCard = typeof location !== 'undefined' && new URLSearchParams(location.search).has('card');
  /** Contacts opens a chat straight into a call (`?call=1`) or its information (`?info=1`, `?info=media` for the pictures and files). Done once the chat is known. */
  let wantAction: 'call' | 'info' | 'media' | null = ((): 'call' | 'info' | 'media' | null => {
    if (typeof location === 'undefined') return null;
    const q = new URLSearchParams(location.search);
    return q.has('call') ? 'call' : q.get('info') === 'media' ? 'media' : q.has('info') ? 'info' : null;
  })();
  const people = new Map<string, GroupMember[]>();
  /** Conversations whose catch-up the server turned away and that are waiting to ask again. */
  const slowWaiting = new Set<string>();
  /** Per conversation, the step a catch-up was asked from and is not answered yet: the cursor may already be past the gap. */
  const askedFrom = new Map<string, number>();
  /** Loaded threads that were not on screen when the line came back: they catch up when next opened. */
  const behind = new Set<string>();
  /** For a conversation opened with a mention in what was unread: the first such message, until it is brought into view. */
  const mentionAt = new Map<string, { id: string }>();
  /** What is typed in the search above the list of conversations. */
  let filter = '';
  /** Your friends, asked for when a search above the list starts, so it finds a friend you have not written to yet. */
  let friends: Person[] | null = null;
  /** What copying a message said ("copied", or that it could not be), and the timer (COPY_NOTE_MS) that takes it away. It shows just above the message field. */
  let copyNote: { text: string; timer: number } | null = null;
  const page: Page = { root, api, deps, update: () => update(), fail: (failure) => handleFailure(failure) };
  const picker = createPicker(page, { openId: () => openId, setDraft: (id, text) => setDraft(id, text), sendSticker: (id, code) => void sendSticker(id, code), manage: () => go('/settings/mystickers'), edit: (pack) => go(`/settings/mystickers?pack=${encodeURIComponent(pack)}`) });
  const pushOffer = createPushOffer(page);
  const voice = createVoiceBar(page, {
    thread: (id) => threadOf(id), closePanels: () => picker.close(), note: (words) => { notice = words; },
    send: (conversation, name, file) => tray.voice(conversation, name, file),
  });
  const mentions = createMentions(page, {
    openId: () => openId, chat: (id) => chatOf(id), members: (id) => people.get(id), loadMembers: (id) => void loadPeople(id),
    setDraft: (id, text) => setDraft(id, text), avatar: (conversation, userId, name) => avatar(name, memberPicture(conversation, userId), 'sm'),
  });
  const typing = createTyping(page, { me: () => me, openId: () => openId, kind: (id) => chatOf(id)?.kind, tell: (id) => live?.typing(id) });
  const personCard = createPersonCard(page, {
    avatar: (name, picture, size, large) => avatar(name, picture, size, large), open: (id) => open(id),
    openNew: async (id) => { if (chatOf(id) === undefined) await refreshList(); open(id); }, closeMenu: () => { menu = null; },
    peopleChanged: () => { people.clear(); if (openId !== null) void loadPeople(openId); void refreshList(); }, signIn: () => go('/sign-in'),
  });
  const forward = createForward(page, {
    me: () => me, shownChats: () => shownChats(), chats: () => chats ?? [], hiddenMatches: (words) => hiddenMatches(words), hiddenLabel: () => hiddenLabel(),
    avatar: (c) => chatAvatar(c), title: (id) => chatOf(id)?.title ?? '', thread: (id) => threadOf(id), persist: () => outbox.persist(), flush: (id) => outbox.flush(id),
    open: (id) => open(id), setDraft: (id, text) => setDraft(id, text), addFiles: (id, files) => tray.add(id, files),
    closeMenu: () => { menu = null; }, note: (words) => { notice = words; }, signIn: () => go('/sign-in'),
  });
  const search = createSearch(page, {
    openId: () => openId, myId: () => me?.id, thread: (id) => threadOf(id), loadHistory: (id) => loadHistory(id), loadOlder: (id, to) => loadOlder(id, to),
    closeInfoPage: () => closeInfoPage(), scrollWithin: (box, el, where) => scrollWithin(box, el, where), clearError: () => { error = null; },
  });
  const tray = createTray(page, { openId: () => openId, thread: (id) => threadOf(id), note: (words) => { notice = words; }, post: (id, what) => outbox.post(id, what), signIn: () => go('/sign-in') });
  const outbox = createOutbox(page, { me: () => me, threads, thread: (id) => threadOf(id), has: (id) => chatOf(id) !== undefined, apply: (id, event) => apply(id, event), signIn: () => go('/sign-in') });
  const listFilter = createListFilter(page, { chats: () => shownChats(), openId: () => openId });
  const listMenu = createListMenu(page, {
    chat: (id) => chatOf(id), closeMenu: () => { menu = null; }, isMuted: (c) => isMuted(c), bell: (c) => choices.bell(c), askBlock: (id) => personCard.askBlock(id), callable: (c) => messages.callable(c), call: (c) => messages.callIn(c),
    leaveGroup: (id) => leaveGroup(id), note: (words) => { notice = words; }, refreshList: () => refreshList(), forget: (id, thread) => forget(id, thread),
    look: (c) => choices.look(c), pinned: () => pinnedChats(),
  });
  const choices = createChoices(page, { chats: () => chats, isMuted: (c) => isMuted(c) });
  const reactions = createReactions(page, {
    me: () => me, chat: (id) => chatOf(id), memberPicture: (conversation, userId) => memberPicture(conversation, userId),
    avatar: (name, picture, size) => avatar(name, picture, size), closeMenu: () => { menu = null; }, error: (failure) => { error = failure; },
  });
  const gestures = createGestures(page, {
    myId: () => me?.id, openMenu: (m, at) => { menu = { id: m.id, confirming: false, ...(at ? { at } : {}) }; update(); },
    reply: (m) => startReply(m), heart: (m) => void reactions.set(m, HEART),
  });
  const stickerPack = createStickerPack(page, { send: (conversation, code) => void sendSticker(conversation, code), edit: (pack) => go(`/settings/mystickers?pack=${encodeURIComponent(pack)}`) });
  const messages = createMessages(page, {
    me: () => me, chat: (id) => chatOf(id), members: (id) => people.get(id), avatar: (conversation, userId, name) => avatar(name, memberPicture(conversation, userId), 'sm'),
    recalled: (mine, name) => recalledText(mine, name), marked: (id) => search.marks(id), fresh: (id) => fresh.has(id), mentionsMe: (m) => mentionsMe(m),
    menuIsFor: (id) => menu?.id === id, toggleMenu: (id, at) => { menu = menu?.id === id ? null : { id, confirming: false, at }; update(); },
    reply: (m) => startReply(m), reveal: (message, conversationId) => void search.reveal({ id: message, conversationId }), person: (id) => personCard.open(id),
    pack: (code, message, conversation) => stickerPack.open(code, message, conversation), stickerGone: (code) => stickerPack.gone(code), markStickerGone: (code) => stickerPack.markGone(code),
    view: (conversation, attachment, local) => viewer.open(conversation, attachment, local), appFile: (a) => choices.askAppFile(a),
    retry: (conversation, clientId) => outbox.retry(conversation, clientId), discard: (conversation, clientId) => outbox.discard(conversation, clientId),
    chips: (m) => reactions.chips(m), gestures,
  });
  const details = createDetails(page, {
    myId: () => me?.id, members: (id) => people.get(id), isMuted: (c) => isMuted(c), bell: (c) => choices.bell(c), look: (c) => choices.look(c),
    search: () => search.start(), reveal: (m) => void search.reveal(m), view: (id, attachment) => viewer.open(id, attachment, null),
    picturesChanged: (id) => viewer.changed(id), pane: (c) => infoPane.view(c), closeInfoPage: () => closeInfoPage(), back: () => backFromInfoPage(), note: (words) => { notice = words; },
  });
  const receipts = createReceipts(page, { held: (id) => threads.get(id), thread: (id) => threadOf(id) });
  const viewer = createViewer(page, {
    openId: () => openId, myId: () => me?.id, thread: (id) => threadOf(id), media: (id) => details.lists(id),
    loadMedia: (id, kind, older, to) => details.load(id, kind, older, to), forward: (a) => forward.start('', [a]),
    reveal: (message, conversation) => void search.reveal({ id: message, conversationId: conversation }), words: (body) => messages.words(body),
  });
  const notices = createFriendNotices(page, { writeTo: (gomId) => writeTo(gomId), openFriends: () => go('/friends') });

  function idFromPath(): string | null { return CONVERSATION_PATH.exec(deps.nav.path())?.[1]?.toLowerCase() ?? null; }
  const chatOf = (id: string | null): Conversation | undefined => (id === null ? undefined : chats?.find((c) => c.id === id));
  const newestSeq = (t: Thread): number => t.messages[t.messages.length - 1]?.seq ?? 0;

  function threadOf(id: string): Thread {
    let t = threads.get(id);
    if (t === undefined) {
      t = { messages: [], pending: [], hasMore: false, loading: false, loaded: false, lastReadAtOpen: 0, unreadAtOpen: 0, jump: false, below: 0, pins: [], pinsOpen: false, editing: null, draft: drafts?.load(id) ?? '', tray: [], replying: null, stick: true, cursor: 0, reads: { enabled: false, seqs: new Map() }, delivered: new Map(), flushing: false, retryTimer: null, failures: 0, attempts: new Map() };
      threads.set(id, t);
    }
    return t;
  }

  // ---- drawing

  /** A round badge: the picture when there is one, else the initials. `size` is '' (48 px), 'sm' or 'xl'. */
  const avatar = (name: string, picture?: string | null, size: '' | 'sm' | 'xl' = '', large = false): TemplateResult =>
    html`<div class="av a${avatarTone(name)} ${size} ${picture ? 'has-pic' : ''}" aria-hidden="true">${picture
      ? html`<img src=${avatarUrl(picture, large)} alt="" loading="lazy" decoding="async">` : initials(name)}</div>`;
  /** The picture of someone in a group, from its member list (asked for when the group opens). */
  /** A conversation's picture: the other person's in a 1:1 chat, the group's own in a group. */
  /** The announcement channel has no name of its own on the server: each person's language names it. */
  const named = (c: Conversation): Conversation => c.kind === 'announce' ? { ...c, title: say.chat.announcements } : c;
  /** A conversation's picture: a megaphone for the announcements, else its picture or initials. */
  const chatAvatar = (c: Conversation | undefined, size: '' | 'sm' | 'xl' = ''): TemplateResult => c?.kind === 'announce'
    ? html`<div class="av a1 ${size}" aria-hidden="true">${icons.megaphone()}</div>` : avatar(c?.title ?? '?', c ? pictureOf(c) : null, size);
  /** The header's picture: in a one-to-one chat it opens the person's card, in a group the group's information, as the name beside it does. */
  const headAvatar = (c: Conversation | undefined) => c?.peer ? html`<button class="av-btn" type="button" data-peer-card-pic aria-label=${say.chat.seeInfo(c.title ?? '')} @click=${() => personCard.open(c.peer!.id)}>${chatAvatar(c)}</button>`
    : c?.kind === 'group' ? html`<button class="av-btn" type="button" data-group-info-pic aria-label=${say.chat.groupInfo} @click=${() => infoPane.openCard(c)}>${chatAvatar(c)}</button>` : chatAvatar(c);
  const pictureOf = (c: Conversation): string | null | undefined => c.kind === 'group' ? c.avatar : c.peer?.avatar;
  const memberPicture = (conversation: string, userId: string): string | null | undefined => people.get(conversation)?.find((m) => m.id === userId)?.avatar;

  /** What is typed and not sent in a chat that is not open: the list shows it in place of the last message. */
  function unsent(c: Conversation): string {
    if (c.id === openId) return '';
    const t = threads.get(c.id);
    return (t === undefined ? drafts?.load(c.id) ?? '' : t.editing === null ? t.draft : '').trim();
  }

  function preview(c: Conversation): string | TemplateResult {
    if (c.wordsHidden === true && c.kind !== 'announce') return say.chat.wordsHidden;
    const draft = unsent(c);
    if (draft !== '') return html`<b class="draft">${say.chat.draft}</b> ${draft}`;
    const last = c.lastMessage;
    if (last === null) return say.chat.noMessagesYet;
    if (last.deleted) return recalledText(last.sender.id === me?.id, c.kind === 'group' ? last.sender.displayName : null);
    if (last.call) return callPreview(last.call, me?.id ?? '');
    return lastLine(c, last);
  }

  /** A message as a line of text: who said it (in a group, and "You:"), then its words, or what it carried. */
  function lastLine(c: Conversation, last: NonNullable<Conversation['lastMessage']>): string {
    const who = c.kind === 'announce' ? '' : last.sender.id === me?.id ? `${say.common.you}: ` : c.kind === 'group' ? `${last.sender.displayName}: ` : '';
    return who + (last.body !== '' ? last.body : last.sticker ? say.chat.sentSticker : last.attachment === 'image' ? say.chat.sentPicture : last.attachment === 'video' ? say.chat.sentVideo : last.attachment === 'file' ? say.chat.sentFile : '');
  }

  /** The desktop app announces a message that is new here, not read, and not from a muted conversation (`desktop.ts`). */
  function announce(c: Conversation): void {
    const last = c.lastMessage;
    if (last === null || deps.desktop === undefined) return;
    const line = last.call ? callPreview(last.call, me?.id ?? '') : lastLine(c, last);
    deps.desktop.notify({ c: c.id, ...noteText(c.title ?? c.peer?.displayName ?? '', line, deps.desktop.settings().level, c.wordsHidden === true) });
  }

  /** What the desktop app's badge counts: unread messages of conversations that are not muted, and each one marked unread. */
  const unreadTotal = (): number => (chats ?? []).reduce((n, c) => n + (isMuted(c) ? 0 : c.unread + (c.unread === 0 && c.markedUnread ? 1 : 0)), 0);

  /** Pinned conversations, up to four, in your order: the cards at the top of Home (the notice board is its own row). */
  const pinnedChats = (): Conversation[] => shownChats().filter((c) => c.pinned === true && c.kind !== 'announce');

  /** A card's colour: your own for it, else the shared one, else yours (no attribute: the page's own pair). */
  const lookOf = (c: Conversation): string | typeof nothing => c.myPalette ?? c.palette ?? nothing;

  const drag = cardsDrag({
    ids: () => pinnedChats().map((c) => c.id),
    order: async (ids) => { const done = await api.orderPins(ids); if (!done.ok) { handleFailure(done); return; } await refreshList(); },
    cancelPress: () => listMenu.pressEnd(),
    timer: deps.timer,
  });

  const card = (c: Conversation) => html`
    <li class="row hcard-cell"><a class="hcard ${c.unread > 0 || c.markedUnread ? 'unread' : ''} ${c.id === openId ? 'active' : ''}" href="/c/${c.id}" data-chat=${c.id} data-card data-palette=${lookOf(c)}
      aria-current=${c.id === openId ? 'page' : nothing} @click=${(e: MouseEvent) => onRowClick(e, c.id)}
      @contextmenu=${(e: MouseEvent) => listMenu.context(e, c.id)}
      @pointerdown=${(e: PointerEvent) => listMenu.pressStart(e, c.id)} @pointermove=${listMenu.pressMove} @pointerup=${listMenu.pressEnd} @pointercancel=${listMenu.pressEnd} @pointerleave=${listMenu.pressEnd}>
      <span class="hcard-face ${c.kind === 'group' ? 'sq' : ''}">${chatAvatar(c)}</span>
      <span class="nm">${c.title ?? '…'}</span>
      <span class="pv">${preview(c)}</span>
      ${c.unread > 0 ? html`<span class="badge ${isMuted(c) ? 'muted' : ''}" aria-label=${say.chat.unreadCount(c.unread)}>${c.unread > 99 ? '99+' : c.unread}</span>`
        : c.markedUnread ? html`<span class="badge dot ${isMuted(c) ? 'muted' : ''}" data-marked-unread role="img" aria-label=${say.chat.markUnread}></span>` : nothing}</a>
      <button class="ib row-more" type="button" data-row-menu=${c.id} aria-label=${say.chat.optionsFor(c.title)} aria-haspopup="menu"
        aria-expanded=${listMenu.isOpenFor(c.id) ? 'true' : 'false'} @click=${(e: MouseEvent) => listMenu.open(c.id, menuPoint(e))}>${icons.more()}</button></li>`;

  const row = (c: Conversation) => html`
    <li class="row ${c.kind === 'announce' ? 'board-row' : ''}"><a class="item ${c.kind === 'announce' ? 'board' : ''} ${c.unread > 0 || c.markedUnread ? 'unread' : ''} ${c.id === openId ? 'active' : ''}" href="/c/${c.id}" data-chat=${c.id}
      aria-current=${c.id === openId ? 'page' : nothing} @click=${(e: MouseEvent) => onRowClick(e, c.id)}
      @contextmenu=${(e: MouseEvent) => listMenu.context(e, c.id)}
      @pointerdown=${(e: PointerEvent) => listMenu.pressStart(e, c.id)} @pointermove=${listMenu.pressMove} @pointerup=${listMenu.pressEnd} @pointercancel=${listMenu.pressEnd} @pointerleave=${listMenu.pressEnd}>
      ${chatAvatar(c)}
      <div class="im">
        <div class="l1">${c.pinned ? html`<span class="pin-mark" role="img" aria-label=${say.chat.pinnedMark}>${icons.pin()}</span>` : nothing}<span class="nm">${c.title ?? '…'}</span>${c.myPalette ?? c.palette ? html`<span class="look-dot" data-palette=${c.myPalette ?? c.palette} role="img" aria-label=${say.chat.ownLook}></span>` : nothing}${c.lastMessage ? html`<span class="tm">${listTime(c.lastMessage.createdAt, deps.now())}</span>` : nothing}</div>
        <div class="l2"><span class="pv ${c.lastMessage?.call && unsent(c) === '' && missedByMe(c.lastMessage.call, me?.id ?? '') ? 'missed-call' : ''}">${c.lastMessage?.call && unsent(c) === '' ? (c.lastMessage.call.callerId === me?.id ? icons.callOut() : icons.callIn()) : nothing}${preview(c)}</span>
          ${isMuted(c) ? html`<span class="mute-mark" role="img" aria-label=${say.chat.mutedMark}>${icons.bellOff()}</span>` : nothing}
          ${c.mentioned ? html`<span class="badge at" data-mentioned role="img" aria-label=${say.chat.mentionedYou}>@</span>` : nothing}
          ${c.unread > 0 ? html`<span class="badge ${isMuted(c) ? 'muted' : ''}" aria-label=${say.chat.unreadCount(c.unread)}>${c.unread > 99 ? '99+' : c.unread}</span>`
            : c.markedUnread ? html`<span class="badge dot ${isMuted(c) ? 'muted' : ''}" data-marked-unread role="img" aria-label=${say.chat.markUnread}></span>` : nothing}</div>
      </div></a>
      <button class="ib row-more" type="button" data-row-menu=${c.id} aria-label=${say.chat.optionsFor(c.title)} aria-haspopup="menu"
        aria-expanded=${listMenu.isOpenFor(c.id) ? 'true' : 'false'} @click=${(e: MouseEvent) => listMenu.open(c.id, menuPoint(e))}>${icons.more()}</button></li>`;

  /** The conversations in view: hidden ones are listed by the server (for a search) and left out here. */
  const shownChats = (): Conversation[] => (chats ?? []).filter((c) => c.hidden !== true);
  /** The conversations whose name matches what is typed above the list (all of them when nothing is typed). */
  const visibleChats = (): Conversation[] => shownChats().filter((c) => matches(c.title ?? '', filter));
  /** Hidden conversations whose name matches what is typed: found by a search only, never listed with nothing typed. */
  const hiddenMatches = (q: string): Conversation[] => q.trim() === '' ? [] : (chats ?? []).filter((c) => c.hidden === true && matches(c.title ?? '', q));
  const hiddenLabel = () => html`<h3 class="hidden-label" data-hidden-label>${say.chat.hiddenLabel}</h3>`;

  /** The browser can say it is offline long before the socket notices (up to a minute and a half): either one shows the bar. */
  const isOffline = (): boolean => offline || !navigator.onLine;
  /** One bar across the whole window, above both panes, with a way to try again now. */
  const banner = () => isOffline()
    ? html`<div class="warn" role="status">${icons.wifiOff()}<span>${say.chat.offline}</span><button class="linkish" type="button" data-retry @click=${() => live?.retryNow()}>${say.common.retry}</button></div>`
    : nothing;

  const empty = () => html`
    <div class="empty">
      <div class="big-icon">${icons.logo()}</div>
      <h2>${say.chat.emptyTitle}</h2>
      <p class="lead">${say.chat.emptyLead}</p>
      <a class="btn" href="/friends">${say.common.addFriends}</a>
    </div>`;

  /** What stands where a message was: in your voice, or theirs (with their name in a group). */
  const recalledText = (mine: boolean, name: string | null): string =>
    mine ? say.chat.recalledByYou : name === null ? say.chat.recalled : say.chat.recalledBy(name);


  /**
   * The menu of the open message: a small list beside the pointer for a mouse, a sheet at the bottom for a finger (the
   * stylesheet decides which). It floats over the thread, so opening it never moves the messages.
   */
  const menuOverlay = (t: Thread) => {
    if (menu === null) return nothing;
    const m = [...t.messages, ...t.pending].find((x) => x.id === menu!.id);
    if (m === undefined) return nothing;
    const mine = m.sender.id === me?.id;
    const close = () => { menu = null; update(); };
    /** Escape, the shade or "Đóng": the menu moves out first (motion.ts). A choice closes it at once. */
    const dismiss = () => dismissMenu(root, close);
    const pinned = t.pins.some((p) => p.id === m.id);
    // What can still be passed on or saved: a trimmed picture or file cannot.
    const kept = (m.attachments ?? []).filter((a) => !a.removed);
    return html`
      <div class="scrim" data-scrim @pointerdown=${pressOnShade} @click=${() => { if (!endsHold()) dismiss(); }}></div>
      <div class="menu ${mine ? 'mine' : ''}" role="menu" aria-label=${say.chat.messageOptions} @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') dismiss(); }}>
      ${menu.hide ? html`
        <p>${say.chat.hideQ}</p>
        <div class="ask"><button class="btn small" type="button" data-confirm-hide @click=${() => void hide(m)}>${say.chat.deleteForMe}</button>
        <button class="btn secondary small" type="button" data-cancel-hide @click=${close}>${say.common.cancel}</button></div>` : menu.confirming ? html`
        <p><b>${say.chat.removeQ}</b></p>
        <button class="mi two danger" type="button" data-confirm-recall @click=${() => void recall(m)}>${icons.undo()}<span><b>${say.chat.recallAll}</b><small>${say.chat.recallAllNote}</small></span></button>
        <button class="mi two" type="button" data-confirm-hide @click=${() => void hide(m)}>${icons.trash()}<span><b>${say.chat.deleteForMe}</b><small>${say.chat.deleteForMeNote}</small></span></button>
        <button class="btn secondary small" type="button" data-cancel-recall @click=${close}>${say.common.cancel}</button>` : html`
        <div class="emoji-row" role="group" aria-label=${say.chat.react}>${EMOJI.map((e) => html`
          <button class="emoji" type="button" data-react=${e} aria-label=${say.chat.reactWith(e)} @click=${() => void reactions.set(m, e)}>${e}</button>`)}</div>
        <div class="items-grid">
        ${chatOf(m.conversationId)?.kind === 'announce' ? nothing : menuItem('reply', icons.reply(), say.chat.reply, () => startReply(m))}
        ${m.sticker ? nothing : menuItem('copy', icons.copy(), say.chat.copy, () => void copyText(m))}
        ${chatOf(m.conversationId)?.kind === 'announce' && me?.isOwner !== true ? nothing : pinned ? menuItem('unpin', icons.pin(), say.chat.unpin, () => void setPin(m, false)) : menuItem('pin', icons.pin(), say.chat.pin, () => void setPin(m, true))}
        ${m.body === '' && !m.sticker && kept.length === 0 ? nothing : menuItem('forward', icons.forward(), say.chat.forward, () => { menu = null; forward.start(m.body, kept, m.sticker ?? null); })}
        ${m.attachments?.length === 1 && kept.length === 1 ? saveItem(kept[0]!) : nothing}
        ${mine && !m.sticker ? menuItem('edit', icons.pencil(), say.chat.edit, () => startEdit(m)) : nothing}
        ${mine ? menuItem('recall', icons.undo(), say.chat.removeMessage, () => { menu = { id: m.id, confirming: true }; update(); }, true)
          : menuItem('hide', icons.trash(), say.chat.deleteForMe, () => { menu = { id: m.id, confirming: false, hide: true }; update(); })}
        </div>
        <button class="btn secondary small close-menu" type="button" data-cancel-recall @click=${dismiss}>${say.common.close}</button>`}
      </div>`;
  };

  /**
   * "Lưu về máy" for a message with one picture or file: a link that downloads it. The menu closes a moment later, once the click
   * has started the download (taking the link away during the click could stop it). Several at once are left to the viewer and
   * the file cards: browsers ask before letting a page download more than one file.
   */
  const saveItem = (a: Attachment): TemplateResult => html`
    <a class="mi" role="menuitem" href=${`/api/attachments/${a.id}`} download=${a.name} data-save
      @click=${() => { window.setTimeout(() => { menu = null; update(); }, 0); }}>${icons.download()}<span>${say.chat.save}</span></a>`;

  /** Whether a message from someone else names you, or says "@all". */
  const mentionsMe = (m: ChatMessage): boolean => m.sender.id !== me?.id && m.deleted !== true && (m.mentionsAll === true || m.mentions?.includes(me?.id ?? '') === true);

  /** The pinned messages: the newest one stays under the header, and a button opens them all. */
  const pinBar = (t: Thread) => t.pins.length === 0 ? nothing : html`
    <div class="pinbar" data-pinbar>
      <button class="pin-top" type="button" data-pin-top @click=${() => void search.reveal(t.pins[0]!)}>
        ${icons.pin()}<span class="pin-text"><b>${say.chat.pinned}</b><span>${t.pins[0]!.sticker ? say.common.sticker : clip(t.pins[0]!.body, CLIP.pin)}</span></span></button>
      ${t.pins.length > 1 ? html`<button class="btn secondary small" type="button" data-pin-all aria-expanded=${t.pinsOpen ? 'true' : 'false'}
        @click=${() => { t.pinsOpen = !t.pinsOpen; update(); }}>${t.pins.length} tin</button>` : nothing}
    </div>
    ${t.pinsOpen ? html`<ul class="pinlist" data-pinlist>${t.pins.map((p) => html`
      <li><button type="button" class="result" data-pin-item=${p.id} @click=${() => void search.reveal(p)}>
        <b>${p.sender.id === me?.id ? say.common.you : p.sender.displayName}</b><small>${listTime(p.createdAt, deps.now())}</small>
        <span>${p.sticker ? say.common.sticker : clip(p.body, CLIP.result)}</span></button></li>`)}</ul>` : nothing}`;


  /** A phone: opens the information page as a step in the history, so the back gesture closes it. */
  function openInfoPage(): void {
    if (openId === null) return;
    infoPage = true;
    deps.nav.push(`/c/${openId}#info`);
    void loadPeople(openId); void details.load(openId, 'image'); void details.load(openId, 'file');
    update();
  }

  /** Brings the information into view: beside the thread on a wide screen the panel opens (and stays), below that the page does. */
  function showInfo(): void {
    if (typeof matchMedia !== 'function' || matchMedia('(min-width: 1200px)').matches) { if (!infoOpen) setInfo(true); return; }
    openInfoPage();
  }

  /** The page's own back button: a step back in the history, as the back gesture is (the step back closes it). */
  function backFromInfoPage(): void { deps.nav.back(); }

  /** Closed by something done on it: its step in the history becomes the conversation again, so back does not reopen it. */
  function closeInfoPage(): void {
    if (!infoPage) return;
    infoPage = false;
    if (openId !== null) deps.nav.replace(`/c/${openId}`);
    update();
  }

  let infoLeaving = false;
  function toggleInfo(): void {
    if (infoLeaving) return;
    if (infoOpen) {
      // Closing slides it out first (motion.ts); a second press meanwhile does nothing.
      infoLeaving = true;
      leaveInfo(root.querySelector('.thread-pane ~ [data-info-panel]'), () => { infoLeaving = false; setInfo(false); });
      return;
    }
    setInfo(true);
  }

  function setInfo(open: boolean): void {
    infoOpen = open;
    try { localStorage.setItem('gom-info', infoOpen ? '1' : '0'); } catch { /* it is just not remembered */ }
    if (infoOpen && openId !== null) { void loadPeople(openId); void details.load(openId, 'image'); void details.load(openId, 'file'); }
    update();
  }

  async function loadPeople(id: string): Promise<void> {
    if (chatOf(id)?.kind !== 'group' || people.has(id)) return;
    const result = await api.groupMembers(id);
    if (!result.ok) return;
    people.set(id, result.data);
    update();
  }

  /** A group's information: its own pane (members, changes in place), with the shared pieces handed in. */
  const infoPane = createInfoPane({
    root, api, update, openCard: (id) => personCard.open(id),
    members: (id) => people.get(id), setMembers: (id, m) => { people.set(id, m); },
    refreshList: () => refreshList(), showInfo, block: (c) => personCard.askBlock(c.peer!.id), leave: (id) => leaveGroup(id), outside: (close) => outside(close),
    picture: (c) => chatAvatar(c, 'xl'), subline: (c) => c.kind === 'announce' ? say.chat.announcementsSub : details.peerLine(c),
    actions: (c) => details.actions(c), pins: () => details.pins(), media: (c) => html`${details.media(c.id)}`, disappear: (c) => details.disappear(c),
    disband: (id) => disbandGroup(id),
  });

  function threadPane(): TemplateResult {
    const c = chatOf(openId);
    if (openId === null) return html`<section class="thread-pane none"><div class="empty welcome"><div class="big-icon">${icons.logo()}</div><h2>Gom</h2><p class="lead">${say.chat.pickOne}</p></div></section>`;
    if (chats !== null && c === undefined) return html`
      <section class="thread-pane">
        <header class="th-head"><a class="ib back" href="/" aria-label=${say.common.back} @click=${onBack}>${icons.back()}</a></header>
        <div class="empty"><p class="lead">${say.chat.chatNotFound}</p></div>
      </section>`;
    const t = threadOf(openId);
    const items = buildThread(t.messages, c?.kind === 'announce' ? '' : me?.id ?? '', t.lastReadAtOpen, t.unreadAtOpen, deps.now(), t.pending);
    // Worked out once a drawing, not once a message: seenText looks through the whole thread.
    const group = c?.kind === 'group', seen = messages.seenText(t, group), tick = messages.tickOf(t, c);
    return html`
      <section class="thread-pane" data-palette=${c ? lookOf(c) : nothing} @dragover=${(e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); }}
        @drop=${(e: DragEvent) => { if (e.dataTransfer?.files.length) { e.preventDefault(); tray.add(openId!, [...e.dataTransfer.files]); } }}>
        <header class="th-head">
          <a class="ib back" href="/" aria-label=${say.common.back} @click=${onBack}>${icons.back()}</a>
          ${headAvatar(c)}
          ${c?.peer ? html`<button class="th-title as-link" type="button" data-peer-card aria-label=${say.chat.seeInfo(c.title ?? '')} @click=${() => personCard.open(c.peer!.id)}>
              <b>${c.title ?? '…'}</b><small>${details.peerLine(c)}</small></button>`
            : c?.kind === 'group' ? html`<button class="th-title as-link" type="button" data-group-info aria-label=${say.chat.groupInfo} @click=${() => infoPane.openCard(c)}>
              <b>${c.title ?? '…'}</b><small>${say.common.members(c.memberCount ?? 0)}</small></button>`
            : html`<div class="th-title"><b>${c?.title ?? '…'}</b>${c?.kind === 'announce' ? html`<small>${say.chat.announcementsSub}</small>` : nothing}</div>`}
          ${c?.disappearSeconds ? html`<span class="th-timer" role="img" data-disappear-on aria-label=${say.chat.disappearIn(say.chat.lasts(c.disappearSeconds))}
            title=${say.chat.disappearIn(say.chat.lasts(c.disappearSeconds))}>${icons.clock()}</span>` : nothing}
          ${messages.callable(c) ? html`<button class="ib" type="button" data-call-start aria-label=${say.calls.call} title=${say.calls.call} @click=${() => messages.callIn(c)}>${icons.call()}</button>` : nothing}
          ${messages.callable(c) && deps.calls?.video() === true ? html`<button class="ib" type="button" data-video-start aria-label=${say.calls.videoCall} title=${say.calls.videoCall} @click=${() => messages.callIn(c, true)}>${icons.videoCam()}</button>` : nothing}
          ${c === undefined ? nothing : html`<button class="ib wide" type="button" data-search aria-label=${say.chat.searchIn} aria-expanded=${search.isOpen() ? 'true' : 'false'}
            @click=${() => search.toggle()}>${icons.search()}</button>
          <button class="ib wide" type="button" data-mute aria-pressed=${isMuted(c) ? 'true' : 'false'}
            aria-label=${isMuted(c) ? say.chat.unmuteAgain : say.common.mute} @click=${() => choices.bell(c)}>${isMuted(c) ? icons.bellOff() : icons.bell()}</button>`}
          ${c === undefined ? nothing : html`<button class="ib info-btn" type="button" data-info aria-label=${say.chat.info} title=${say.chat.info} aria-pressed=${infoOpen ? 'true' : 'false'} @click=${toggleInfo}>${icons.info()}</button>
            <button class="ib info-page-btn" type="button" data-info-page-open aria-label=${say.chat.info} title=${say.chat.info} @click=${openInfoPage}>${icons.info()}</button>`}
        </header>
        ${search.view()}
        ${pinBar(t)}
        <div class="backdrop" data-pattern=${c?.myPattern ?? c?.pattern ?? storedPattern()}>
        <div class="msgs" @scroll=${(e: Event) => onScroll(openId!, e.target as HTMLElement)}>
          ${mentionAt.has(c?.id ?? '') ? html`<button class="tomention" type="button" data-to-mention aria-label=${say.chat.toMention}
            @click=${() => { const at = mentionAt.get(openId!); mentionAt.delete(openId!); if (at !== undefined) void search.reveal({ id: at.id, conversationId: openId! }); }}>@</button>` : nothing}
          ${t.hasMore ? html`<button class="btn secondary small more" type="button" data-older ?disabled=${t.loading} @click=${() => void loadOlder(openId!)}>${say.chat.older}</button>` : nothing}
          ${repeat(items, (i) => i.key, (i) => messages.item(i, group, seen, tick))}
        </div>
        ${copyNote === null ? nothing : html`<div class="copy-note" role="status" data-copy-note>${copyNote.text}</div>`}
        </div>
        ${menuOverlay(t)}
        ${viewer.view()}
        ${t.stick ? nothing : html`<button class="toend" type="button" data-to-end aria-label=${say.chat.toLatest} @click=${() => toLatest(t)}>${icons.down()}</button>`}
        ${t.below > 0 ? html`<button class="jump" type="button" data-jump-bottom @click=${() => toLatest(t)}>${icons.down()}<span>${say.chat.newBelow(t.below)}</span></button>` : nothing}
        ${forward.view()}
        ${personCard.view()}
        ${stickerPack.view()}
        ${c === undefined ? nothing : typing.line(c.id, c.kind)}
        ${mentions.view()}
        ${c?.peer?.deleted ? html`
          <p class="closed-note" role="status" data-peer-deleted>${say.chat.peerDeletedNote}</p>` : c?.kind === 'announce' && me?.isOwner !== true ? html`
          <p class="closed-note" role="status" data-owner-only>${say.chat.ownerOnlyPost}</p>` : html`
          ${t.editing === null ? nothing : html`
            <div class="replybar" data-editbar>
              <div class="rb-text"><b>${say.chat.editing}</b></div>
              <button class="ib" type="button" data-cancel-edit aria-label=${say.chat.cancelEdit} @click=${() => cancelAnswering(t)}>${icons.close()}</button>
            </div>`}
          ${t.replying === null ? nothing : html`
            <div class="replybar" data-replybar>
              <div class="rb-text"><b>${say.chat.replyingTo(t.replying.sender?.id === me?.id ? say.chat.yourself : t.replying.sender?.displayName ?? '')}</b><span>${t.replying.sticker ? say.common.sticker : messages.quoted(t.replying)}</span></div>
              <button class="ib" type="button" data-cancel-reply aria-label=${say.chat.cancelReply} @click=${() => cancelAnswering(t)}>${icons.close()}</button>
            </div>`}
          ${tray.view(t)}
          ${voice.current()?.conversation === openId ? voice.bar(voice.current()!) : html`
          <form class="composer" @submit=${(e: Event) => { e.preventDefault(); holdMic(); void send(openId!); }}>
            ${t.editing === null ? html`
              <button class="ib attach" type="button" data-plus aria-label=${say.chat.plus} aria-haspopup="menu" aria-expanded=${attachOpen ? 'true' : 'false'}
                @click=${() => { attachOpen = !attachOpen; update(); }}>${icons.plus()}</button>
              ${attachOpen ? html`
                <div class="scrim" data-attach-scrim @click=${closeAttach}></div>
                <div class="attach-menu" role="menu" aria-label=${say.chat.plus} @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') closeAttach(); }}>
                  <button class="mi" type="button" role="menuitem" data-gallery @click=${() => { closeAttach(); root.querySelector<HTMLInputElement>('input[name="gallery"]')?.click(); }}>${icons.image()}<span>${say.chat.picturesAndVideos}</span></button>
                  <button class="mi" type="button" role="menuitem" data-attach @click=${() => { closeAttach(); root.querySelector<HTMLInputElement>('input[name="files"]')?.click(); }}>${icons.attach()}<span>${say.chat.attach}</span></button>
                </div>` : nothing}
              <input class="file-input" type="file" name="gallery" accept="image/*,video/*" multiple tabindex="-1" aria-hidden="true"
                @change=${(e: Event) => { const input = e.target as HTMLInputElement; tray.add(openId!, [...(input.files ?? [])]); input.value = ''; }}>
              <input class="file-input" type="file" name="files" multiple tabindex="-1" aria-hidden="true"
                @change=${(e: Event) => { const input = e.target as HTMLInputElement; tray.add(openId!, [...(input.files ?? [])]); input.value = ''; }}>` : nothing}
            <div class="field">
            <textarea name="message" rows="1" data-kept aria-label=${say.chat.typeMessage} placeholder=${say.chat.typeMessage} autocomplete="off" enterkeyhint="enter"
              .value=${liveValue(t.draft)} @input=${onDraft} @keydown=${onKey} @click=${(e: Event) => mentions.watch(e.target as HTMLTextAreaElement)} @keyup=${(e: KeyboardEvent) => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') mentions.watch(e.target as HTMLTextAreaElement); }} @paste=${(e: ClipboardEvent) => tray.paste(e)}
              @focus=${() => { if (picker.isOpen()) { picker.close(); update(); } }}></textarea>
            ${t.editing === null ? picker.button() : nothing}
            </div>
            ${voice.offered(t) ? html`<button class="send" type="button" data-voice aria-label=${say.chat.recordVoice} @click=${() => { if (micHeld === null) void voice.start(openId!); }}>${icons.mic()}</button>`
              : html`<button class="send" type="submit" aria-label=${say.chat.send} @mousedown=${keepFocus} ?disabled=${t.tray.some((i) => i.state !== 'done')}>${icons.send()}</button>`}
          </form>`}
          ${t.editing === null ? picker.panel(openId!) : nothing}`}
      </section>`;
  }

  /**
   * The list, or with something typed above it, what it finds by name: friends (their conversations, then friends not written to
   * yet), then groups, then hidden conversations under their own heading. Messages are searched inside a conversation only.
   */
  const listView = () => {
    if (filter.trim() === '') {
      const unread = listFilter.unread();
      if (unread !== null) {
        return unread.length === 0 ? html`<p class="hint nomatch" data-no-unread>${say.chat.noUnread}</p>`
          : html`<div class="items"><ul class="rows">${repeat(unread, (c) => c.id, row)}</ul></div>`;
      }
      const pinned = pinnedChats();
      const board = shownChats().filter((c) => c.kind === 'announce');
      const rest = shownChats().filter((c) => c.kind !== 'announce' && c.pinned !== true);
      return html`<div class="items">
        ${board.length === 0 ? nothing : html`<ul class="rows">${repeat(board, (c) => c.id, row)}</ul>`}
        ${pinned.length === 0 ? nothing : html`<ul class="cards" data-cards @pointerdown=${drag.down} @pointermove=${drag.move} @pointerup=${drag.up} @pointercancel=${drag.cancel} @click=${{ handleEvent: drag.click, capture: true }}>${repeat(pinned, (c) => c.id, card)}</ul>`}
        <ul class="rows">${repeat(rest, (c) => c.id, row)}</ul></div>`;
    }
    const shown = visibleChats();
    const directs = shown.filter((c) => c.kind === 'direct');
    const groups = shown.filter((c) => c.kind === 'group' || c.kind === 'announce');
    const talkedTo = new Set((chats ?? []).map((c) => c.peer?.gomId).filter((g) => g !== undefined));
    const others = (friends ?? []).filter((f) => !talkedTo.has(f.gomId) && matches(`${f.displayName} ${f.gomId}`, filter));
    const found = hiddenMatches(filter);
    if (directs.length === 0 && others.length === 0 && groups.length === 0 && found.length === 0) return html`<p class="hint nomatch" data-no-match>${say.chat.noChatsFound}</p>`;
    // One scroller for all, so each part follows the one before instead of splitting the pane.
    return html`<div class="items">
      ${directs.length === 0 && others.length === 0 ? nothing : html`<h3 class="hidden-label" data-found-friends>${say.chat.foundFriends}</h3>
        <ul class="rows">${repeat(directs, (c) => c.id, row)}${repeat(others, (f) => f.gomId, friendRow)}</ul>`}
      ${groups.length === 0 ? nothing : html`<h3 class="hidden-label" data-found-groups>${say.chat.foundGroups}</h3><ul class="rows">${repeat(groups, (c) => c.id, row)}</ul>`}
      ${found.length === 0 ? nothing : html`${hiddenLabel()}<ul class="rows" data-hidden-list>${repeat(found, (c) => c.id, row)}</ul>`}</div>`;
  };

  /** A friend the search found who has no conversation with you yet: a tap makes it and opens it. */
  const friendRow = (f: Person) => html`<li class="row"><button type="button" class="item" data-start-chat=${f.gomId} @click=${() => void chatWith(f.gomId)}>
      ${avatar(f.displayName, f.avatar)}
      <div class="im"><div class="l1"><span class="nm">${f.displayName}</span></div><div class="l2"><span class="pv">@${f.gomId}</span></div></div></button></li>`;

  const view = () => html`
    <div class="chat" data-pane=${openId === null ? 'list' : 'thread'} data-infostate=${infoOpen && openId !== null ? 'open' : 'closed'}>
      ${banner()}
      <section class="list-pane">
        <header class="bar">
          <a class="brand" href="/" aria-label=${say.chat.home} @click=${onHome}>${icons.logo()}<span>Gom</span></a>
        </header>
        ${chats === null || chats.length === 0 ? nothing : html`
          <div class="searchfield input list-search">${icons.search()}
            <input type="search" name="filter" aria-label=${say.common.searchChats} placeholder=${say.common.search} autocomplete="off" maxlength=${limits().nameChars}
              .value=${liveValue(filter)} @input=${(e: Event) => { filter = (e.target as HTMLInputElement).value; update(); loadFriends(); }}
              @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { filter = ''; update(); } }}></div>`}
        ${chats === null || chats.length === 0 || filter.trim() !== '' ? nothing : html`<div class="list-filter">${listFilter.control()}</div>`}
        ${pushOffer.view()}
        ${errorBox(error)}
        ${notice === '' ? nothing : html`<p class="note" role="status">${notice}</p>`}
        ${me === null || chats === null ? nothing : shownChats().length === 0 && filter === '' ? empty() : listView()}
        ${tabBar('chats', { badge: notices.badge(), onChats: onHome })}
      </section>
      ${threadPane()}
      ${openId !== null && infoOpen && chatOf(openId) !== undefined ? details.panel(chatOf(openId)!, threadOf(openId)) : nothing}
      ${openId !== null && infoPage && chatOf(openId) !== undefined ? details.sheet(chatOf(openId)!, threadOf(openId)) : nothing}
      ${listMenu.view()}
      ${openId === null ? personCard.view() : nothing}
      ${choices.muteView()}
      ${openId !== null && chatOf(openId)?.kind === 'group' ? infoPane.overlays(chatOf(openId)!) : nothing}
      ${choices.appFileView()}
      ${forward.shareView()}
      ${choices.lookView()}
      ${listMenu.undoView()}
      ${notices.view()}
    </div>`;

  /**
   * Scrolls the message list, and only it, so that `el` is at its top or in its middle (as far as the list can go). Not
   * scrollIntoView: when the list cannot scroll that far (the first unread message near the end), that also scrolls the page
   * around it, and the header goes off the top of the screen.
   */
  function scrollWithin(box: HTMLElement, el: HTMLElement, where: 'start' | 'center'): void {
    const offset = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    box.scrollTop = Math.max(0, where === 'start' ? offset : offset - (box.clientHeight - el.offsetHeight) / 2);
  }

  /** What the app was last told is being looked at. */
  let told: string | null | undefined;
  function tellViewing(): void {
    const now = openId !== null && deps.visible() ? openId : null;
    if (now === told) return;
    told = now;
    deps.viewing?.(now);
  }

  function update(): void {
    dropExpired();
    render(view(), root);
    tellViewing();
    deps.desktop?.unread(unreadTotal());
    msgsHeight = root.querySelector<HTMLElement>('.msgs')?.clientHeight ?? 0;
    const asked = wantCard && openId !== null ? chatOf(openId) : undefined;
    if (asked?.kind === 'group') { wantCard = false; deps.nav.replace(`/c/${asked.id}`); infoPane.openCard(asked); return; }
    const wanted = wantAction !== null && openId !== null ? chatOf(openId) : undefined;
    if (wanted !== undefined) {
      const action = wantAction;
      wantAction = null;
      deps.nav.replace(`/c/${wanted.id}`);
      if (action === 'call') { if (messages.callable(wanted)) messages.callIn(wanted); }
      else { showInfo(); if (action === 'media') infoPane.openMedia(wanted); }
    }
    scheduleExpiry();
    placeMenu();
    showDialogs();
    const after = root.querySelector<HTMLElement>('.msgs');
    if (after === null || openId === null) return;
    const t = threadOf(openId);
    if (scrollAnchor !== null) { after.scrollTop += after.scrollHeight - scrollAnchor; scrollAnchor = null; return; }
    if (t.jump) {
      // The first unread message is where reading starts. It can be drawn only once the history is here.
      const divider = after.querySelector<HTMLElement>('.newdiv');
      if (divider !== null) { t.jump = false; t.stick = false; scrollWithin(after, divider, 'start'); return; }
      if (t.loaded) t.jump = false;   // the first unread one is further back than what was loaded: read from the end
    }
    if (t.stick) after.scrollTop = after.scrollHeight;
  }

  /**
   * A dialog is drawn away rather than closed, so the browser never gives focus back and it falls to the page. When one has gone and
   * focus is nowhere, it goes back to what opened the dialog, if that is still on the page (a menu item that closed with its menu is not:
   * focus then stays nowhere, as before).
   */
  function returnFocus(): void {
    for (const [dialog, opener] of openers) {
      if (dialog.isConnected) continue;
      openers.delete(dialog);
      const nowhere = document.activeElement === null || document.activeElement === document.body;
      if (nowhere && opener?.isConnected === true && root.querySelector('dialog[data-modal][open]') === null) (opener as HTMLElement).focus?.();
    }
  }

  /** The element that had focus when each open dialog opened. */
  const openers = new Map<HTMLDialogElement, Element | null>();
  /** The last element outside a dialog to have focus: a press on a button does not focus it in every browser, so this is the fallback. */
  let lastFocus: Element | null = null;
  document.addEventListener('focusin', (e) => {
    const target = e.target as Element | null;
    if (target !== null && target.closest?.('dialog') === null) lastFocus = target;
  });

  /**
   * A dialog drawn for the first time is opened as a modal one (the rest of the page cannot be reached, and Escape or the Back gesture
   * closes it). Then the viewer's strip is moved to the current picture, if asked for.
   */
  function showDialogs(): void {
    returnFocus();
    for (const d of root.querySelectorAll<HTMLDialogElement>('dialog[data-modal]')) {
      if (d.open) continue;
      // What had focus when it opened (the page's own element, not another dialog's).
      openers.set(d, document.activeElement !== null && document.activeElement !== document.body ? document.activeElement : lastFocus);
      if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    }
    viewer.place();
  }

  // ---- the person's actions

  function onRowClick(e: MouseEvent, id: string): void {
    // The tap that may end a long press arrives with the menu already open; it does not also open the conversation.
    if (listMenu.isOpen()) { e.preventDefault(); return; }
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open(id);
  }

  function onBack(e: MouseEvent): void {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    deps.nav.push('/');
    toList();
  }

  /** Back to the list: on a phone the conversation slides out (motion.ts), as it slid in. */
  function toList(): void {
    voice.cancel();
    const leaving = openId;
    const close = () => { if (openId === leaving) { openId = null; update(); } };
    if (leaving === null) close(); else slideThread('out', close);
  }

  /** The Gom button: back to the start of the app (the list, nothing open). Already there, it does nothing. */
  function onHome(e: MouseEvent): void {
    if (openId === null) { if (!(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) e.preventDefault(); return; }
    onBack(e);
  }

  /**
   * At the bottom, a long thread drops its oldest rows (`chat/trim.ts`) and offers them back through "Tải tin cũ hơn". Not while the
   * reader is further up (they are reading what would go), while loading, or while the jump to the first unread message is pending.
   */
  function trimAtBottom(t: Thread): void {
    if (!t.stick || !t.loaded || t.loading || t.jump) return;
    const kept = trimmedToNewest(t.messages);
    if (kept === null) return;
    t.messages = kept;
    t.hasMore = true;
    // The "new messages" divider goes before the first message after what was read at opening; with the older ones gone it would
    // land on the first row kept. The reader is at the bottom, and has read to it.
    if (kept[0]!.seq > t.lastReadAtOpen) t.unreadAtOpen = 0;
  }

  /** The arrow to the latest message: to the bottom, where an old thread is trimmed. */
  function toLatest(t: Thread): void {
    t.below = 0;
    t.stick = true;
    trimAtBottom(t);
    update();
  }

  function onScroll(id: string, box: HTMLElement): void {
    const t = threadOf(id);
    const wasStuck = t.stick;
    const hadNew = t.below;
    t.stick = box.scrollHeight - box.scrollTop - box.clientHeight < GAP_NEAR_BOTTOM_PX;
    if (t.stick) t.below = 0;
    if (t.stick && !wasStuck) trimAtBottom(t);
    // The arrow to a mention goes once that message has come into view.
    const at = mentionAt.get(id);
    const target = at === undefined ? null : box.querySelector<HTMLElement>(`[data-msg="${at.id}"]`);
    if (target !== null) {
      const [row, view] = [target.getBoundingClientRect(), box.getBoundingClientRect()];
      if (row.bottom > view.top && row.top < view.bottom) { mentionAt.delete(id); update(); }
    }
    // The arrow to the end shows while you are away from it: the page is drawn again when that changes, not on every scroll.
    if (wasStuck !== t.stick || hadNew !== t.below) update();
    if (t.stick) markRead(id);
  }

  function onDraft(e: Event): void {
    const field = e.target as HTMLTextAreaElement;
    if (openId === null) return;
    const wasEmpty = threadOf(openId).draft.trim() === '';
    setDraft(openId, field.value);
    if (field.value.trim() !== '' && threadOf(openId).editing === null) typing.say(openId);
    mentions.watch(field);
    if (wasEmpty !== (field.value.trim() === '') && deps.recordVoice !== undefined) update();   // the send button and the microphone trade places
  }

  /** The words in the message field, kept for a reload too; not while they are a sent message's being changed. */
  function setDraft(id: string, text: string): void {
    const t = threadOf(id);
    t.draft = text;
    if (t.editing === null) drafts?.save(id, text);
  }

  /** The send button takes no focus: a phone would close its keyboard. */
  const keepFocus = (e: Event) => e.preventDefault();

  /** The microphone takes the send button's place as the words go; for a moment a tap there is the send's second tap, not a recording. */
  let micHeld: number | null = null;
  function holdMic(): void {
    if (deps.recordVoice === undefined) return;
    if (micHeld !== null) deps.timer.clear(micHeld);
    micHeld = deps.timer.set(() => { micHeld = null; }, MIC_AFTER_SEND_MS);
  }

  /** Lets go of the change or the answer being written (its ✕, or Escape). A change's words go with it; an answer's stay. */
  function cancelAnswering(t: Thread): void {
    if (t.editing !== null) { t.editing = null; t.draft = ''; }
    else t.replying = null;
    update();
  }

  function onKey(e: KeyboardEvent): void {
    if (mentions.onKey(e)) return;
    if (e.key === 'Escape' && !e.isComposing && openId !== null) {
      const t = threadOf(openId);
      if (t.editing !== null || t.replying !== null) { e.preventDefault(); cancelAnswering(t); }
      return;
    }
    // Up in an empty field, on a keyboard: change the last thing you wrote.
    if (e.key === 'ArrowUp' && !e.shiftKey && !deps.coarsePointer() && openId !== null) {
      const t = threadOf(openId);
      const last = t.draft === '' && t.editing === null ? [...t.messages].reverse().find((m) => !m.notice && m.sender.id === me?.id) : undefined;
      if (last !== undefined && last.deleted !== true && !last.sticker && last.body !== '') { e.preventDefault(); startEdit(last); }
      return;
    }
    // Enter sends on a keyboard; Shift+Enter is a new line; a word still being composed (Telex, VNI) must not be cut off.
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || deps.coarsePointer() || openId === null) return;
    e.preventDefault();
    void send(openId);
  }

  function open(id: string): void {
    deps.nav.push(`/c/${id}`);
    if (openId === null) slideThread('in', () => show(id)); else show(id);   // from the list, a phone slides the conversation in
  }

  /** Makes this conversation the open one: starts loading it, and remembers what was unread now. */
  function show(id: string): void {
    if (voice.current() !== null && voice.current()!.conversation !== id) voice.cancel();
    openId = id;
    const t = threadOf(id);
    const c = chatOf(id);
    if (c?.hidden) listMenu.unhide(c);
    if (c !== undefined) { t.lastReadAtOpen = c.lastReadSeq; t.unreadAtOpen = c.unread; }
    if (c?.mentioned && c.firstMentionId) mentionAt.set(id, { id: c.firstMentionId }); else mentionAt.delete(id);
    t.stick = true;
    t.jump = t.unreadAtOpen > 0;
    t.below = 0;
    picker.close();
    update();
    deps.clearNotifications?.(id);
    if (!t.loaded) void loadHistory(id);
    else if (behind.delete(id)) catchUp(id);
    // A 1:1 conversation's info panel lists the groups you share: that comes from the person's card, asked for as it opens.
    if (c?.peer && !personCard.has(c.peer.id)) void personCard.load(c.peer.id);
    markRead(id);
    if (infoOpen) { void details.load(id, 'image'); void details.load(id, 'file'); }
    // A group's members are asked for when it opens: the side panel lists them, and the thread shows their pictures.
    void loadPeople(id);
  }

  // ---- loading

  /** The first page of a conversation being asked for, so something waiting for it (going to a found message) waits for the same one. */
  const historyLoads = new Map<string, Promise<void>>();

  function loadHistory(id: string): Promise<void> {
    let loading = historyLoads.get(id);
    if (loading === undefined) {
      loading = fetchHistory(id).finally(() => historyLoads.delete(id));
      historyLoads.set(id, loading);
    }
    return loading;
  }

  async function fetchHistory(id: string): Promise<void> {
    const t = threadOf(id);
    if (t.loading) return;
    t.loading = true;
    const result = await api.history(id, undefined);
    t.loading = false;
    if (!result.ok) { handleFailure(result); return; }
    t.messages = mergeMessages(t.messages, result.data.messages);
    t.hasMore = result.data.hasMore;
    t.cursor = Math.max(t.cursor, result.data.lastSeq);
    t.loaded = true;
    update();
    markRead(id);
    void receipts.fetch(id);
    void refreshPins(id);
  }

  /** The page before the oldest one here; with `to`, everything back to that message at once (a jump: one answer, one drawing). */
  async function loadOlder(id: string, to?: string): Promise<void> {
    const t = threadOf(id);
    const oldest = t.messages[0]?.seq;
    if (t.loading || oldest === undefined) return;
    t.loading = true; update();
    const result = await api.history(id, oldest, to);
    t.loading = false;
    if (!result.ok) { handleFailure(result); return; }
    t.messages = mergeMessages(result.data.messages, t.messages);
    t.hasMore = result.data.hasMore;
    t.stick = false;
    scrollAnchor = root.querySelector<HTMLElement>('.msgs')?.scrollHeight ?? null;
    update();
  }

  /** Their one-to-one conversation (new friends have one already), opened. */
  async function writeTo(gomId: string): Promise<void> {
    const result = await api.openDirect(gomId);
    if (!result.ok) { handleFailure(result); return; }
    if (chatOf(result.data.id) === undefined) await refreshList();
    open(result.data.id);
  }

  async function refreshList(): Promise<void> {
    const result = await api.conversations();
    if (!result.ok) { handleFailure(result); return; }
    const first = chats === null;
    chats = result.data.map(named);
    receipts.listed(chats);
    error = null;
    // An address that opens the page on a conversation that is not here (a typo, an old link, one left long ago) is no place to stay: the list, and the address says so.
    // (One that goes while it is open says so instead, as a group that ended.)
    if (first && openId !== null && chatOf(openId) === undefined) { openId = null; deps.nav.replace('/'); }
    update();
  }

  function handleFailure(failure: Failure): void {
    if (failure.error === 'unauthorized') { go('/sign-in'); return; }
    error = failure;
    update();
  }

  // ---- reading and the list

  /** Whether the newest message is on screen. */
  function atEnd(): boolean {
    const box = root.querySelector<HTMLElement>('.msgs');
    return box !== null && box.scrollHeight - box.scrollTop - box.clientHeight < GAP_NEAR_BOTTOM_PX;
  }

  /** Read means: this conversation is open, the window is in front, and its newest message is on screen. */
  const reading = (id: string): boolean => id === openId && deps.visible() && (threadOf(id).stick || atEnd());

  /** Asks for what a thread already loaded has missed. */
  function catchUp(id: string): void {
    const t = threadOf(id);
    syncFrom(id, t.cursor);
    void receipts.fetch(id);
    void refreshPins(id);
  }

  function syncFrom(id: string, after: number): void {
    askedFrom.set(id, Math.min(after, askedFrom.get(id) ?? after));
    live?.sync(id, after);
  }

  function markRead(id: string): void {
    const c = chatOf(id);
    const t = threads.get(id);
    if (c === undefined || t === undefined || !t.loaded || !reading(id)) return;
    const newest = newestSeq(t);
    // A conversation marked unread is read by opening it, even with nothing new in it.
    if (newest <= c.lastReadSeq && c.unread === 0 && !c.markedUnread) return;
    c.lastReadSeq = Math.max(c.lastReadSeq, newest);
    c.unread = 0;
    c.markedUnread = false;
    c.mentioned = false;
    c.firstMentionSeq = null;
    c.firstMentionId = null;
    update();
    void api.markRead(id, newest);
  }

  /** Takes a created event into the thread and the list. Safe to apply twice: the second time changes nothing. */
  function apply(conversation: string, event: ChatEvent): void {
    const message = event.message;
    const c = chatOf(conversation);
    if (c === undefined) { if (chats !== null) void refreshList(); return; }

    // A message taken back leaves the viewer (if its picture was the one shown, the viewer is gone); the others keep their place.
    if (event.kind === 'deleted') viewer.changed(conversation);

    details.follow(conversation, event);

    // Someone else's message is on this device now, whether or not anyone looks at it.
    if (event.kind === 'created' && c.kind !== 'announce' && message.sender.id !== me?.id) receipts.have(conversation, event.seq);

    const t = threads.get(conversation);
    if (t !== undefined) {
      const had = t.cursor;
      t.pending = t.pending.filter((p) => p.clientId !== message.clientId);
      // The message being answered was taken back: there is nothing left to answer.
      if (event.kind === 'deleted' && t.replying?.id === message.id) t.replying = null;
      if (event.kind === 'deleted' && t.editing?.id === message.id) { t.editing = null; t.draft = ''; }
      if (event.kind === 'updated' && t.pins.some((p) => p.id === message.id)) void refreshPins(conversation);
      const had2 = t.messages.length;
      // A change to a message this device has not loaded is not added: a lone old message would break the paging.
      if (event.kind !== 'updated' || t.messages.some((x) => x.id === message.id)) t.messages = mergeMessages(t.messages, [message]);
      // Something new from someone else while you are reading further up: say so, and offer the way down.
      if (event.kind === 'created' && t.loaded && !t.stick && t.messages.length > had2 && message.sender.id !== me?.id && !message.notice && conversation === openId) t.below++;
      if (event.kind === 'created' && t.loaded && t.messages.length > had2 && message.sender.id !== me?.id && !message.notice && conversation === openId) {
        fresh.add(message.id);
        setTimeout(() => { fresh.delete(message.id); }, 600);
      }
      // A number is missing: ask the server to fill in from the last step we knew of.
      if (t.loaded && event.seq > had + 1) syncFrom(conversation, had);
      t.cursor = Math.max(t.cursor, event.seq);
      trimAtBottom(t);
    }

    if (event.seq > c.lastSeq) {
      c.lastSeq = event.seq;
      if (event.kind === 'deleted') {
        // A message taken back: the preview says so if it was the last one, and it is no longer something to read.
        if (c.lastMessage?.seq === message.seq) c.lastMessage = { ...c.lastMessage, body: '', deleted: true };
        if (message.seq > c.lastReadSeq && message.sender.id !== me?.id && c.unread > 0) c.unread--;
      } else if (event.kind === 'updated') {
        // The same message changed (its reactions, its words): the preview follows its words, nothing else about the list moves.
        if (c.lastMessage?.seq === message.seq) c.lastMessage = { ...c.lastMessage, body: message.body.slice(0, limits().listPreviewChars) };
      } else if (!message.notice || message.notice.call) {   // a notice says what happened; it is not what was last said, and nothing to read (a call is both)
        const call = message.notice?.call ?? null;
        c.lastMessage = {
          seq: message.seq, body: message.body.slice(0, limits().listPreviewChars),
          createdAt: message.createdAt, sender: message.sender, deleted: message.deleted === true, attachment: message.attachments?.[0]?.kind ?? null, sticker: message.sticker ?? null, call,
        };
        const toRead = call ? missedByMe(call, me?.id ?? '') : message.sender.id !== me?.id && message.deleted !== true;
        const seen = reading(conversation);
        if (toRead && !seen) c.unread++;
        if (toRead && !seen && !isMuted(c)) announce(c);
        // Its notification may be on screen already: it is being read here.
        if (toRead && seen) deps.clearNotifications?.(conversation);
        if (toRead && mentionsMe(message)) {
          // Not yet read: the list marks it; and in the thread, if you are reading further up, the arrow takes you to it.
          if (!seen) { c.mentioned = true; c.firstMentionSeq ??= message.seq; c.firstMentionId ??= message.id; }
          if (conversation === openId && deps.visible() && !threadOf(conversation).stick && !mentionAt.has(conversation)) mentionAt.set(conversation, { id: message.id });
        }
        c.hidden = false;   // something new was said: a hidden conversation is back, as the server has it
        chats = [c, ...(chats ?? []).filter((x) => x !== c)];
      }
    }
    update();
    if (conversation === openId) markRead(conversation);
    if (event.kind === 'created' && (message.notice?.type === 'filesTrimmed' || message.notice?.type === 'messagesTrimmed')) afterTrim(conversation);
  }

  /**
   * The owner trimmed old pictures and files, or old messages, here. The notice does not say which, so what this page holds of the
   * conversation is asked for again: the thread from its newest page (with its pins), and the side panel's lists. The viewer closes.
   */
  function afterTrim(id: string): void {
    details.forget(id);
    if (viewer.conversation() === id) viewer.close();
    const t = threads.get(id);
    if (t?.loaded) {
      t.messages = []; t.hasMore = false; t.loaded = false;
      if (id === openId) void loadHistory(id);
    }
    if (id === openId && infoOpen) { void details.load(id, 'image'); void details.load(id, 'file'); }
    update();
  }

  // ---- muting

  /** Muted now: until turned back on, or for a while that has not ended yet (it ends by itself, also while the page is open). */
  function isMuted(c: Conversation): boolean {
    return c.muted === true && (c.mutedUntil == null || Date.parse(c.mutedUntil) > deps.now().getTime());
  }

  // ---- opening the menu without the button

  /** Takes a conversation out of the list; with `thread`, what this page holds of its messages goes too. */
  function forget(id: string, thread: boolean): void {
    chats = (chats ?? []).filter((x) => x.id !== id);
    if (thread) { const t = threads.get(id); if (t !== undefined) { t.messages = []; t.pins = []; t.hasMore = false; t.loaded = false; } details.forget(id); }
    if (openId === id) { deps.nav.push('/'); openId = null; }
    update();
  }

  /** Puts the open menu where it was asked for, after drawing (`menu.ts`). */
  function placeMenu(): void {
    placeMenuAt(root.querySelector<HTMLElement>(listMenu.isOpen() ? '.menu[data-conversation-menu]' : '.menu'), listMenu.isOpen() ? listMenu.at() : menu?.at);
  }

  // ---- editing

  /** Puts the words of one of your messages in the composer; sending then changes that message instead of making a new one. */
  function startEdit(m: Shown): void {
    menu = null;
    const t = threadOf(m.conversationId);
    t.editing = { id: m.id };
    t.replying = null;
    t.draft = m.body;
    const known = new Map<string, string>();
    for (const who of m.mentions ?? []) { const name = who === me?.id ? me.displayName : people.get(m.conversationId)?.find((p) => p.id === who)?.displayName; if (name !== undefined) known.set(who, name); }
    mentions.remember(m.conversationId, known);
    update();
    const field = root.querySelector<HTMLTextAreaElement>('.composer textarea');
    field?.focus();
  }

  async function saveEdit(id: string): Promise<void> {
    const t = threadOf(id);
    const body = t.draft.trim();
    if (t.editing === null || body === '') return;
    const target = t.editing.id;
    const mentioned = mentions.ids(id, body);
    const result = mentioned.length > 0 ? await api.edit(id, target, body, mentioned) : await api.edit(id, target, body);
    if (!result.ok) { error = result; update(); return; }   // what was typed stays, so it can be tried again
    error = null;
    t.editing = null;
    t.draft = '';
    update();
  }

  // ---- pinned messages

  async function refreshPins(id: string): Promise<void> {
    const result = await api.pins(id);
    if (!result.ok) return;   // a nicety: without it the bar just does not show
    const t = threadOf(id);
    t.pins = result.data.pins;
    if (t.pins.length <= 1) t.pinsOpen = false;
    update();
  }

  async function setPin(m: Shown, on: boolean): Promise<void> {
    menu = null;
    const result = on ? await api.pin(m.conversationId, m.id) : await api.unpin(m.conversationId, m.id);
    if (!result.ok) { error = result; update(); return; }
    error = null;
    await refreshPins(m.conversationId);
  }

  // ---- answering and copying

  /** The next message will answer this one: shown above the composer until sent or cancelled. */
  function startReply(m: Shown): void {
    menu = null;
    const t = threadOf(m.conversationId);
    const body = [...m.body];
    const most = limits().quoteChars;
    t.replying = { id: m.id, sender: m.sender, snippet: body.length > most ? body.slice(0, most).join('') : m.body, ...(m.sticker ? { sticker: m.sticker } : {}),
      ...(m.attachments?.length ? { attachment: m.attachments[0]!.kind } : {}) };
    update();
    root.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus();
  }

  async function copyText(m: Shown): Promise<void> {
    menu = null;
    let text: string;
    try { await navigator.clipboard.writeText(m.body); text = say.chat.copied; } catch { text = say.chat.copyFailed; }
    if (copyNote !== null) deps.timer.clear(copyNote.timer);
    copyNote = { text, timer: deps.timer.set(() => { copyNote = null; update(); }, COPY_NOTE_MS) };
    update();
  }


  /** The group is no longer yours (you left it, or it was ended): out of the list, and back to the list. */
  function groupGone(id: string): void {
    chats = (chats ?? []).filter((c) => c.id !== id);
    deps.nav.push('/');
    openId = null;
    update();
    void refreshList();
  }

  async function leaveGroup(id: string): Promise<void> {
    const result = await api.leaveGroup(id);
    if (!result.ok) { handleFailure(result); return; }
    groupGone(id);
  }

  async function disbandGroup(id: string): Promise<void> {
    const result = await api.disband(id);
    if (!result.ok) { handleFailure(result); return; }
    groupGone(id);
  }

  /** Asks for your friends once a search above the list starts (again for each new search, as friends come and go). */
  function loadFriends(): void {
    if (filter.trim() === '') { friends = null; return; }
    if (friends !== null) return;
    friends = [];
    void api.friends().then((result) => {
      if (!result.ok || filter.trim() === '') return;
      friends = result.data.friends;
      update();
    });
  }

  /** A friend found by the search, not written to yet: their conversation, made now, opened, and the search done. */
  async function chatWith(gomId: string): Promise<void> {
    const result = await api.openDirect(gomId);
    if (!result.ok) { handleFailure(result); return; }
    filter = '';
    friends = null;
    if (chatOf(result.data.id) === undefined) await refreshList();
    open(result.data.id);
  }

  // ---- deleting a message for yourself

  /** Takes a message out of this device's view: it goes from the thread, and the list is asked again (the preview may have changed). */
  function drop(conversation: string, messageId: string): void {
    viewer.changed(conversation);
    details.removed(conversation, messageId);
    const t = threads.get(conversation);
    if (t !== undefined) {
      t.messages = t.messages.filter((x) => x.id !== messageId);
      if (t.replying?.id === messageId) t.replying = null;
      if (t.editing?.id === messageId) { t.editing = null; t.draft = ''; }
    }
    if (menu?.id === messageId) menu = null;
    search.forget(messageId);
    update();
    void refreshList();
  }

  async function hide(m: Shown): Promise<void> {
    const result = await api.hideMessage(m.conversationId, m.id);
    menu = null;
    if (!result.ok) { error = result; update(); return; }
    error = null;
    drop(m.conversationId, m.id);
  }

  // ---- taking a message back

  async function recall(m: Shown): Promise<void> {
    const result = await api.recall(m.conversationId, m.id);
    menu = null;
    if (!result.ok) { error = result; update(); return; }
    error = null;
    // Show it at once. The server's own "deleted" event follows and changes nothing more.
    const t = threads.get(m.conversationId);
    if (t !== undefined) t.messages = mergeMessages(t.messages, [{ ...m, body: '', deleted: true }]);
    const c = chatOf(m.conversationId);
    if (c?.lastMessage?.seq === m.seq) c.lastMessage = { ...c.lastMessage, body: '', deleted: true };
    update();
  }

  deps.shares?.onShare((share) => forward.share(share));
  deps.desktop?.onOpen((id) => { if (chatOf(id) !== undefined) open(id); });   // a notification was clicked

  // A keyboard's picture goes where a pasted one would: into the open conversation, only while its message box has the focus.
  deps.keyboardImages?.((file) => {
    if (openId === null) return;
    const box = root.querySelector('textarea[name="message"]');
    if (box === null || root.ownerDocument.activeElement !== box) return;
    tray.add(openId, [file]);
  });

  // ---- disappearing messages

  /** Takes away the messages whose time is up (the server deletes them too, within half a minute), and pins of them. */
  function dropExpired(): void {
    const now = deps.now().getTime();
    const gone = (m: { expiresAt?: string | null }) => m.expiresAt != null && Date.parse(m.expiresAt) <= now;
    for (const t of threads.values()) {
      if (t.messages.some(gone)) t.messages = t.messages.filter((m) => !gone(m));
      if (t.pins.some(gone)) t.pins = t.pins.filter((m) => !gone(m));
    }
  }

  let expiryTimer: number | null = null;
  let expiryAt = Infinity;
  /** One timer, for the next message due anywhere in what is loaded: at its time the page is drawn again without it. */
  function scheduleExpiry(): void {
    const now = deps.now().getTime();
    let soonest = Infinity;
    for (const t of threads.values()) for (const m of t.messages) {
      if (m.expiresAt == null) continue;
      const at = Date.parse(m.expiresAt);
      if (at > now && at < soonest) soonest = at;
    }
    if (soonest === expiryAt) return;
    if (expiryTimer !== null) deps.timer.clear(expiryTimer);
    expiryTimer = null;
    expiryAt = soonest;
    if (soonest !== Infinity) expiryTimer = deps.timer.set(() => { expiryTimer = null; expiryAt = Infinity; update(); }, Math.min(soonest - now, 2 ** 31 - 1));
  }

  async function send(id: string): Promise<void> {
    const t = threadOf(id);
    if (t.editing !== null) { await saveEdit(id); return; }
    const body = t.draft.trim();
    const ready = t.tray.filter((i) => i.state === 'done' && i.attachment !== undefined).map((i) => i.attachment!);
    if ((body === '' && ready.length === 0) || me === null) return;
    if (t.tray.some((i) => i.state !== 'done')) return;   // still going up, or failed: remove or retry it first
    const mentioned = mentions.ids(id, body);
    setDraft(id, '');
    t.tray = [];
    await outbox.post(id, { body, ...(ready.length > 0 ? { attachments: ready } : {}), ...(mentioned.length > 0 ? { mentions: mentioned } : {}) });
  }

  /** Sends a sticker at once (as the answer, if one is being written). Like words, it waits behind anything still on its way. */
  async function sendSticker(id: string, code: string): Promise<void> {
    if (me === null || threadOf(id).editing !== null) return;
    rememberSticker(code);
    await outbox.post(id, { body: '', sticker: code });
  }

  // ---- start

  const handlers: LiveHandlers = {
    call: (frame) => deps.calls?.frame(frame),
    state(connected) {
      offline = !connected;
      update();
      if (!connected) return;
      deps.calls?.resync();
      for (const [id, t] of threads) if (t.loaded && id !== openId) behind.add(id);
      askedFrom.clear();
      outbox.retryAll();
      void notices.refresh(false);   // a request may have come while this page was away: the push told of it, the badge catches up
      void refreshList().then(() => {
        if (openId === null) return;
        const t = threads.get(openId);
        if (t?.loaded) { syncFrom(openId, t.cursor); void receipts.fetch(openId); }
      });
    },
    event: (conversation, event) => {
      if (event.kind === 'created') typing.stop(conversation, event.message.sender.id);   // what they were writing has arrived
      apply(conversation, event);
    },
    typing: (conversation, userId, name) => typing.show(conversation, userId, name),
    friends: () => void notices.refresh(true),
    conversations() {
      void refreshList();
      if (openId !== null) void receipts.fetch(openId);   // a switch may have been flipped by someone
    },
    hidden: (conversation, messageId) => drop(conversation, messageId),
    // Deleted for you on another device: what this page holds goes, and an open thread asks again (it is empty now, for you).
    cleared: (conversation) => afterTrim(conversation),
    pins: (conversation) => { if (threads.get(conversation)?.loaded) void refreshPins(conversation); },
    read: (conversation, userId, seq) => receipts.read(conversation, userId, seq),
    delivered: (conversation, userId, seq) => receipts.delivered(conversation, userId, seq),
    events(conversation, events, hasMore) {
      askedFrom.delete(conversation);
      for (const e of events) apply(conversation, e);
      const last = events[events.length - 1];
      if (hasMore && last !== undefined) syncFrom(conversation, last.seq);
    },
    readElsewhere(conversation, seq) {
      const c = chatOf(conversation);
      if (c === undefined || seq <= c.lastReadSeq) return;
      // Only part of it was read there: the server knows what is left.
      if (seq < c.lastSeq) { void refreshList(); return; }
      c.lastReadSeq = seq;
      c.unread = 0;
      c.mentioned = false;
      c.firstMentionSeq = null;
      c.firstMentionId = null;
      deps.clearNotifications?.(conversation);
      update();
    },
    slow(conversation) {
      // Too many catch-up requests too fast: wait a moment and ask again from where this device really is (one wait per conversation).
      if (slowWaiting.has(conversation)) return;
      slowWaiting.add(conversation);
      deps.timer.set(() => {
        slowWaiting.delete(conversation);
        const t = threads.get(conversation);
        if (t?.loaded) syncFrom(conversation, askedFrom.get(conversation) ?? t.cursor);
      }, SLOW_RETRY_MS);
    },
    ended: () => go('/sign-in'),
    replaced() { notice = say.chat.replaced; update(); },
    // Not reconnecting on purpose: the page must reload, and the update bar says so; "reconnecting" would not be true.
    tooOld() { offline = false; update(); },
  };

  // Back from the information page (its own step in the history) only closes it.
  deps.nav.onPop(() => {
    const done = () => { infoPage = false; const id = idFromPath(); if (id === null) toList(); else show(id); };
    // Stepping back from the information page slides it out, as it slid in.
    if (infoPage && idFromPath() === openId) leaveSheet(root.querySelector('.info-sheet'), done); else done();
  });
  document.addEventListener('visibilitychange', () => {
    told = undefined; tellViewing();
    if (!deps.visible()) return;
    live?.retryNow();
    outbox.retryAll();
    if (openId !== null) { markRead(openId); deps.clearNotifications?.(openId); }
  });
  // The window comes to the front without having been hidden (another window was over it).
  addEventListener('focus', () => { if (openId !== null && deps.visible()) { markRead(openId); deps.clearNotifications?.(openId); } });

  addEventListener('online', () => { update(); live?.retryNow(); outbox.retryAll(); });
  addEventListener('offline', () => update());
  // The keyboard opening shortens the window: someone reading the newest messages keeps them in view (they would sit behind the keyboard), as in Zalo.
  const keepEnd = (): void => {
    const box = root.querySelector<HTMLElement>('.msgs');
    if (box === null) return;
    const shrunk = msgsHeight - box.clientHeight;
    if (msgsHeight > 0 && shrunk > 0 && box.scrollHeight - box.scrollTop - box.clientHeight < GAP_NEAR_BOTTOM_PX + shrunk) box.scrollTop = box.scrollHeight;
    msgsHeight = box.clientHeight;
  };
  addEventListener('resize', keepEnd);
  window.visualViewport?.addEventListener('resize', keepEnd);

  
  update();
  void api.me().then(async (result) => {
    if (!result.ok) { handleFailure(result); return; }
    // Someone who asked to join and is not yet a member sees only the waiting screen: no list, no socket.
    if ((result.data.standing ?? 'member') !== 'member') {
      mountWaiting(root, api, go, result.data, (check) => document.addEventListener('visibilitychange', () => { if (deps.visible()) check(); }));
      return;
    }
    me = result.data;
    rememberAppCalls(me.appCalls === true);
    outbox.use(me.gomId);
    drafts = deps.drafts?.(me.gomId) ?? null;
    for (const [id, t] of threads) if (t.draft === '' && t.editing === null) t.draft = drafts?.load(id) ?? '';
    // A reload loses files picked but not sent, and a change being made to a sent message; typed words are kept (drafts).
    deps.holdReload?.(() => deps.calls?.busy() === true || [...threads.values()].some((t) => t.tray.length > 0 || t.editing !== null) || voice.current() !== null);
    live = deps.live(handlers);
    live.start();
    void notices.refresh(false);   // the number on the contacts icon; what is already waiting is not announced
    await refreshList();
    outbox.restore();
    if (openId !== null) show(openId);
    deps.shares?.ready();
    void pushOffer.offer();
  });
}
