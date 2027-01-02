import { render } from 'preact';
import { SHOWN } from '../shell.js';
import type { Pusher } from '../push.js';
import type { Api, Attachment, ChatEvent, ChatMessage, Conversation, Failure, Reply, ReportTarget } from '../api.js';
import { createOfflineBar } from '../chat/offline.js';
import { CLIP, buildThread, callPreview, listTime, mergeChange, mergeMessages, missedByMe, playLength, type Shown, type Noted } from '../chat/model.js';
import type { LiveControl, LiveHandlers } from '../chat/live.js';
import { noConnection$, OfflineNote } from '../view/offline.js';
import * as icons from '../view/icons.js';
import { MenuItem } from '../view/menu.js';
import { ErrorBox, TabBar } from '../view/ui.js';
import { endsHold, forgetHold, placeMenu as placeMenuAt, pressOnShade } from '../menu.js';
import { createInfoPane } from '../chat/infopane.js';
import { createAccountNotices } from '../chat/accountnotices.js';
import { createFriendNotices } from '../chat/friendnotices.js';
import { createMentions } from '../chat/mentions.js';
import { createTyping } from '../chat/typing.js';
import { ChatAvatar, ChatList, type ListContext, type ListShown } from '../chat/chatlist.js';
import { createViewer } from '../chat/viewer.js';
import type { SealedFiles } from '../e2e/files.js';
import { isAppFile } from '../appfiles.js';
import { saveSealed } from '../chat/sealedmedia.js';
import { isSealed, pictureSrc } from '../chat/picture.js';
import { createReceipts } from '../chat/receipts.js';
import { createDetails } from '../chat/details.js';
import { createSafety, type SafetyKeeper } from '../chat/safety.js';
import type { SealedChats } from '../chat/sealed.js';
import { createMessages } from '../chat/messages.js';
import { createChoices } from '../chat/choices.js';
import { createGestures } from '../chat/gestures.js';
import { EMOJI, HEART, createReactions } from '../chat/reactions.js';
import { createListMenu } from '../chat/listmenu.js';
import { createListFilter } from '../chat/listfilter.js';
import { createPlusMenu } from '../chat/plusmenu.js';
import { cardsDrag } from '../chat/cardsdrag.js';
import { createOutbox } from '../chat/outbox.js';
import type { Thread } from '../chat/store.js';
import { trimmedToNewest } from '../chat/trim.js';
import { createThreads } from '../chat/threads.js';
import { createRoomRows } from '../chat/rooms.js';
import type { Rooms } from '../rooms/room.js';
import { createTray, isVideoFile, type PreparedVideo } from '../chat/tray.js';
import { createForward } from '../chat/forward.js';
import { createPersonCard } from '../chat/personcard.js';
import { createScroller } from '../chat/scroller.js';
import { createPageState, createThread } from '../chat/store.js';
import { createHeld } from '../view/held.js';
import { createComposer } from '../chat/composer.js';
import { createStickerPack } from '../chat/stickerpack.js';
import { createSearch } from '../chat/search.js';
import { createVoiceBar } from '../chat/voicebar.js';
import type { Page } from '../chat/page.js';
import { createPicker } from '../chat/picker.js';
import { createPushOffer } from '../chat/pushoffer.js';
import { ACCOUNT_NOTE, createDesktopNotes, REQUESTS_NOTE } from '../chat/desktopnotes.js';
import { createOwnerNews, OWNER_NOTES } from '../chat/ownernews.js';
import type { Desktop } from '../desktop.js';
import { dismissMenu, leaveSheet, slideThread } from '../motion.js';
import { outside } from '../ui.js';
import { matches } from '../search.js';
import { clip } from '../text.js';
import { firstChars } from '../chars.js';
import { storedPattern } from '../theme.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { mountWaiting } from './waiting.js';
import type { Calls } from '../calls/call.js';
import type { AppShare } from '../app.js';
import { rememberAppCalls } from '../calls/here.js';
import type { Recording } from '../voice.js';

/** Everything the page takes from its surroundings, so a test can stand in for each. */
export interface ChatDeps {
  /** Opens the sheet that reports a message, a person or a group to the owner (legal.js, fetched then). */
  report?: (target: ReportTarget) => void;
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
  /** Set while this device has no keys and the person has put the question off (E2E-23): goes back to it. */
  keysMissing?: () => void;
  /** One-to-one chats are encrypted: what is sent there is sealed on this device, and no edit is offered yet. */
  encrypted?: boolean;
  /** The opened pictures of encrypted chats, where encryption is on. */
  files?: SealedFiles;
  /** Hears, by conversation, whose account key changed (E2E-45) or who was given the keys of earlier messages (E2E-56). */
  keyNews?: (heard: (conversation: string, news: 'changed' | 'given', name?: string) => void) => void;
  /** The safety number of a one-to-one chat, where encryption is on (E2E-57). */
  safety?: SafetyKeeper;
  /** A group's keys, where encryption is on and this device has the person's. */
  sealedChats?: SealedChats;
  /** Messages written but not yet delivered, kept for this person across a reload. */
  outbox(gomId: string): OutboxStore;
  /** Words typed in a conversation's message field and not sent yet, kept across a reload of this tab (not after it is closed). */
  drafts?(gomId: string): { load(conversation: string): string; save(conversation: string, text: string): void };
  /** Hands over a question the update watcher asks before reloading by itself: true while a reload would lose something. */
  holdReload?(busy: () => boolean): void;
  /** Hands over what a pull of the list does: fetch it again, in the page (PLT-24). */
  pullFetch?(fetch: () => Promise<void>): void;
  /** Closes this device's notifications of a conversation once it is on screen. */
  /** `read`: closed because it was read, not opened here: a notice of a message taken back, or of a mention added later, stays. */
  clearNotifications?(conversation: string, read?: boolean): void;
  /** Brings an address to the front when the page holds more than the chats (`shell.ts`); false: the chat page opens it itself. */
  showChat?: (path: string) => boolean;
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
  prepareVideo?(file: File, onProgress: (fraction: number) => void, maxBytes: number): Promise<PreparedVideo | 'too_long' | null>;
  /** A picture or video as it may go: itself, drawn again, a clean copy, or null when it cannot (video.ts). */
  asSent?(file: File): Promise<File | null>;
  /** In the Android app: what another app shared into Gom. `ready` is said once the list is drawn; `done` once the app may delete its copies. */
  shares?: { onShare(callback: (share: AppShare) => void): void; ready(): void; done(): void };
  /** Records a voice message from the microphone (`voice.ts`); without it there is no microphone button. */
  recordVoice?(): Promise<Recording | 'denied' | 'unsupported'>;
  /** Voice calls: the page's own, or the Android app's; offered only when they are ready. */
  calls?: Calls;
  /** Audio rooms, where this browser can be in one (`rooms/room.tsx`). */
  rooms?: Rooms;
}

export interface OutboxStore {
  load(): OutboxItem[];
  add(item: OutboxItem): void;
  update(item: OutboxItem): void;
  remove(clientId: string): void;
}
export interface OutboxItem { conversation: string; clientId: string; body: string; createdAt: string; replyTo?: Reply; attachments?: Attachment[]; sticker?: string; mentions?: string[]; noMentions?: boolean; failed?: Failure }

/** How long to wait before asking again after the server said "slow down". */
const SLOW_RETRY_MS = 1000;
const COPY_NOTE_MS = 2000;
export { isVideoFile, playLength, type PreparedVideo };

const CONVERSATION_PATH = /^\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** The signed-in start page: the list of conversations and, beside it (or instead of it on a phone), the open thread. */
export function mountChat(root: HTMLElement, api: Api, go: (path: string) => void, deps: ChatDeps): void {
  forgetHold();
  /** Writing to anything the page draws from has it drawn again, once, after the code that wrote is done. */
  const held = createHeld(() => update());
  const state = createPageState({
    openId: idFromPath(),
    infoOpen: ((): boolean => { try { return localStorage.getItem('gom-info') === '1'; } catch { return false; } })(),
  }, () => update());
  /** A conversation as the server lists it, telling of writes to it; some of its names come and go. */
  const followed = (c: Conversation): Conversation => held.object(c, ['deliveredSeq', 'lastSeq', 'lastReadSeq', 'unread', 'lastMessage', 'memberCount', 'joinApproval', 'mentioned',
    'firstMentionSeq', 'firstMentionId', 'role', 'avatar', 'palette', 'pattern', 'myPalette', 'myPattern', 'wordsHidden', 'muted', 'mutedUntil', 'pinned', 'markedUnread', 'hidden', 'disappearSeconds', 'title', 'peer']);
  const threads = new Map<string, Thread>();
  let drafts: ReturnType<NonNullable<ChatDeps['drafts']>> | null = null;
  let live: LiveControl | null = null;
  const scroller = createScroller(root, deps.timer);
  /** Contacts' "Thông tin nhóm" arrives as `/c/<id>?card=1`: the group's card opens once the list says it is a group. */
  let wantCard = typeof location !== 'undefined' && new URLSearchParams(location.search).has('card');
  /** Contacts opens a chat straight into a call (`?call=1`) or its information (`?info=1`, `?info=media` for the pictures and files). Done once the chat is known. */
  let wantAction: 'call' | 'info' | 'media' | null = ((): 'call' | 'info' | 'media' | null => {
    if (typeof location === 'undefined') return null;
    const q = new URLSearchParams(location.search);
    return q.has('call') ? 'call' : q.get('info') === 'media' ? 'media' : q.has('info') ? 'info' : null;
  })();
  /** Conversations whose catch-up the server turned away and that are waiting to ask again. */
  const slowWaiting = new Set<string>();
  /** Per conversation, the step a catch-up was asked from and is not answered yet: the cursor may already be past the gap. */
  const askedFrom = new Map<string, number>();
  /** Loaded threads that were not on screen when the line came back: they catch up when next opened. */
  const behind = new Set<string>();
  const page: Page = { root, api, deps, held, update: () => update(), flush: () => draw(), fail: (failure) => handleFailure(failure) };
  deps.files?.listen(() => update());
  const topics = createThreads(page, { chats: () => state.chats ?? [], openId: () => state.openId, open: (id) => open(id),
    rooms: (group) => roomRows.section(group),
    preview: (c, last) => last.deleted ? recalledText(last.sender.id === state.me?.id, last.sender.displayName, last.removed === true) : lastLine(c, last) });
  const roomRows = createRoomRows(page, deps.rooms, { chat: (id) => chatOf(id), me: () => state.me, panel: topics });
  const picker = createPicker(page, { openId: () => state.openId, setDraft: (id, text) => composer.setDraft(id, text), sendSticker: (id, code) => void composer.sendSticker(id, code), manage: () => go('/settings/mystickers'), edit: (pack) => go(`/settings/mystickers?pack=${encodeURIComponent(pack)}`) });
  const pushOffer = createPushOffer(page);
  const accountNotices = createAccountNotices(page, { changePassword: () => go('/settings/account'), arrived: (words) => { if (!deps.visible()) desktopNotes?.account(words); } });
  const voice = createVoiceBar(page, {
    thread: (id) => threadOf(id), closePanels: () => picker.close(), note: (words) => { state.notice = words; },
    send: (conversation, name, file) => tray.voice(conversation, name, file),
  });
  const mentions = createMentions(page, {
    openId: () => state.openId, chat: (id) => chatOf(id), members: (id) => peopleIn(id), loadMembers: (id) => void loadPeople(id),
    setDraft: (id, text) => composer.setDraft(id, text), picture: (conversation, userId) => memberPicture(conversation, userId),
  });
  const typing = createTyping(page, { me: () => state.me, openId: () => state.openId, kind: (id) => chatOf(id)?.kind, tell: (id) => live?.typing(id) });
  const personCard = createPersonCard(page, { open: (id) => open(id),
    openNew: async (id) => { if (chatOf(id) === undefined) await refreshList(); open(id); }, closeMenu: () => { state.menu = null; },
    peopleChanged: () => { state.people = new Map(); if (state.openId !== null) void loadPeople(state.openId); void refreshList(); }, signIn: () => go('/sign-in'),
  });
  const forward = createForward(page, {
    me: () => state.me, openId: () => state.openId, encrypted: (id) => sealedOnly(id), seals: (id) => sealedOnly(id) || (deps.sealedChats !== undefined && chatOf(id)?.kind === 'group'), shownChats: () => shownChats(), chats: () => state.chats ?? [], hiddenMatches: (words) => hiddenMatches(words),
    title: (id) => chatOf(id)?.title ?? '', thread: (id) => threadOf(id), hold: (id, clientId) => outbox.hold(id, clientId), discard: (id, clientId) => outbox.discard(id, clientId), flush: (id) => outbox.flush(id),
    open: (id) => open(id), setDraft: (id, text) => composer.setDraft(id, text), addFiles: (id, files) => tray.add(id, files),
    closeMenu: () => { state.menu = null; }, note: (words) => { state.notice = words; }, signIn: () => go('/sign-in'),
  });
  const search = createSearch(page, {
    openId: () => state.openId, myId: () => state.me?.id, thread: (id) => threadOf(id), loadHistory: (id) => loadHistory(id), loadOlder: (id, to) => loadOlder(id, to),
    closeInfoPage: () => closeInfoPage(), scrollWithin: (box, el, where) => scroller.within(box, el, where), clearError: () => { state.error = null; },
  });
  const tray = createTray(page, { openId: () => state.openId, sealed: (id) => sealedOnly(id), thread: (id) => threadOf(id), note: (words) => { state.notice = words; }, post: (id, what) => outbox.post(id, what), signIn: () => go('/sign-in') });
  const outbox = createOutbox(page, { me: () => state.me, threads, thread: (id) => threadOf(id), has: (id) => chatOf(id) !== undefined, apply: (id, event) => apply(id, event), signIn: () => go('/sign-in') });
  const listFilter = createListFilter(page, { chats: () => shownChats(), openId: () => state.openId });
  const plusMenu = createPlusMenu(page, go);
  const listMenu = createListMenu(page, {
    chat: (id) => chatOf(id), closeMenu: () => { state.menu = null; }, isMuted: (c) => isMuted(c), bell: (c) => choices.bell(c), askBlock: (id) => personCard.askBlock(id), callable: (c) => messages.callable(c), call: (c) => messages.callIn(c),
    leaveGroup: (id) => leaveGroup(id), note: (words) => { state.notice = words; }, refreshList: () => refreshList(), forget: (id, thread) => forget(id, thread),
    look: (c) => choices.look(c), pinned: () => pinnedChats(),
  });
  const choices = createChoices(page, { chats: () => state.chats, isMuted: (c) => isMuted(c) });
  const reactions = createReactions(page, {
    me: () => state.me, chat: (id) => chatOf(id), memberPicture: (conversation, userId) => memberPicture(conversation, userId),
    closeMenu: () => { state.menu = null; }, error: (failure) => { state.error = failure; },
  });
  const gestures = createGestures(page, {
    myId: () => state.me?.id, openMenu: (m, at) => { state.menu = { id: m.id, confirming: false, ...(at ? { at } : {}) }; },
    reply: (m) => composer.startReply(m), heart: (m) => void reactions.set(m, HEART),
  });
  const stickerPack = createStickerPack(page, { send: (conversation, code) => void composer.sendSticker(conversation, code), edit: (pack) => go(`/settings/mystickers?pack=${encodeURIComponent(pack)}`) });
  const messages = createMessages(page, {
    me: () => state.me, chat: (id) => chatOf(id), members: (id) => peopleIn(id), picture: (conversation, userId) => memberPicture(conversation, userId),
    recalled: (mine, name, removed) => recalledText(mine, name, removed), marked: (id) => search.marks(id), fresh: (id) => state.fresh.has(id), mentionsMe: (m) => mentionsMe(m),
    menuIsFor: (id) => state.menu?.id === id, toggleMenu: (id, at) => { state.menu = state.menu?.id === id ? null : { id, confirming: false, at }; },
    reply: (m) => composer.startReply(m), reveal: (message, conversationId) => void search.reveal({ id: message, conversationId }), person: (id) => personCard.open(id),
    pack: (code, message, conversation) => stickerPack.open(code, message, conversation), stickerGone: (code) => stickerPack.gone(code), markStickerGone: (code) => stickerPack.markGone(code),
    view: (conversation, attachment, local) => viewer.open(conversation, attachment, local), appFile: (a) => choices.askAppFile(a),
    retry: (conversation, clientId) => outbox.retry(conversation, clientId), discard: (conversation, clientId) => outbox.discard(conversation, clientId),
    chips: (m) => <>{reactions.chips(m)}{topics.line(m)}</>, openOn: (id) => reactions.openOn(id), threadLines: (m) => topics.lines(m), join: (m) => roomRows.joinLine(m), gestures,
  });
  const safety = createSafety(page);
  const details = createDetails(page, {
    safety,
    myId: () => state.me?.id, members: (id) => peopleIn(id), isMuted: (c) => isMuted(c), bell: (c) => choices.bell(c), look: (c) => choices.look(c),
    search: () => search.start(), reveal: (m) => void search.reveal(m), view: (id, attachment) => viewer.open(id, attachment, null), appFile: (a) => choices.askAppFile(a),
    picturesChanged: (id) => viewer.changed(id), pane: (c, headed) => infoPane.view(c, headed), part: (c) => infoPane.part(c), closeInfoPage: () => closeInfoPage(), back: () => backFromInfoPage(), note: (words) => { state.notice = words; },
  });
  const receipts = createReceipts(page, { held: (id) => threads.get(id), thread: (id) => threadOf(id) });
  const viewer = createViewer(page, {
    openId: () => state.openId, myId: () => state.me?.id, thread: (id) => threadOf(id), media: (id) => details.lists(id), appFile: (a) => choices.askAppFile(a),
    loadMedia: (id, kind, older, to) => details.load(id, kind, older, to), forward: (a) => forward.start('', [a]),
    reveal: (message, conversation) => void search.reveal({ id: message, conversationId: conversation }), words: (body) => messages.words(body),
  });
  /** A conversation whose messages are words and stickers only, written once. */
  const sealedOnly = (id: string): boolean => deps.encrypted === true && (isDirect(home(id)) || deps.sealedChats?.isSealed(home(id)) === true);
  const isDirect = (id: string): boolean => chatOf(id)?.kind === 'direct';
  /** Whether nothing said readably there may be changed (E2E-41): a group takes no readable words, with keys or not. */
  const sealedChanges = (id: string): boolean => sealedOnly(id) || (deps.encrypted === true && chatOf(home(id))?.kind === 'group');
  deps.sealedChats?.listen(() => update());
  /** An element of a group's keys, which e2e.js draws in. */
  const keysOf = (id: string, part: 'bar' | 'members') => <div key={`${part}:${id}`} data-group-keys={part} ref={(el: HTMLElement | null) => { if (el) deps.sealedChats?.draw(el, id, part); }} />;
  deps.keyNews?.((id, news, name) => { void safety.load(id); state.notice = (news === 'changed' ? say.chat.keyChanged : say.chat.keysGiven)(name ?? chatOf(id)?.title ?? ''); });
  const composer = createComposer(page, {
    sealedOnly, sealedChanges, blocked: (id) => safety.blocked(id) || deps.sealedChats?.blocked(home(id)) === true,
    me: () => state.me, openId: () => state.openId, thread: (id) => threadOf(id), memberName: (conversation, userId) => peopleIn(conversation)?.find((p) => p.id === userId)?.displayName,
    closeMenu: () => { state.menu = null; }, error: (failure) => { state.error = failure; }, keep: (id, words) => drafts?.save(id, words), kept: (id) => drafts?.load(id) ?? '',
    post: (id, what) => outbox.post(id, what), quoted: (reply) => messages.quoted(reply), mentions, picker, tray, typing, voice,
  });
  const notices = createFriendNotices(page, { writeTo: (gomId) => writeTo(gomId), openFriends: () => go('/friends'), asked: (name) => { if (!deps.visible()) desktopNotes?.friendRequest(name); } });

  function idFromPath(): string | null { return CONVERSATION_PATH.exec(deps.nav.path())?.[1]?.toLowerCase() ?? null; }
  const chatOf = (id: string | null): Conversation | undefined => (id === null ? undefined : state.chats?.find((c) => c.id === id) ?? topics.conversation(id));
  /** A thread's group, else the conversation itself: its people, its keys and its settings are the group's. */
  const home = (id: string): string => chatOf(id)?.thread?.group ?? id;
  const peopleIn = (id: string) => state.people.get(home(id));
  const newestSeq = (t: Thread): number => t.messages[t.messages.length - 1]?.seq ?? 0;

  /** The map without this conversation. */
  const without = <V,>(map: ReadonlyMap<string, V>, id: string): ReadonlyMap<string, V> => new Map([...map].filter(([key]) => key !== id));

  function threadOf(id: string): Thread {
    let t = threads.get(id);
    if (t === undefined) {
      t = createThread(drafts?.load(id) ?? '', () => update());
      threads.set(id, t);
    }
    return t;
  }

  // ---- drawing

  /** The announcement channel has no name of its own on the server: each person's language names it. */
  const named = (c: Conversation): Conversation => c.kind === 'announce' ? { ...c, title: say.chat.announcements } : c;
  /** The header's picture: in a one-to-one chat it opens the person's card, in a group the group's information, as the name beside it does. */
  const headAvatar = (c: Conversation | undefined) => {
    const picture = c ? <ChatAvatar c={c} /> : <div class="av a1" aria-hidden="true" />;
    return c?.peer ? <button class="av-btn" type="button" data-peer-card-pic="" aria-label={say.chat.seeInfo(c.title ?? '')} onClick={() => personCard.open(c.peer!.id)}>{picture}</button>
      : c?.kind === 'group' ? <button class="av-btn" type="button" data-group-info-pic="" aria-label={say.chat.groupInfo} onClick={() => infoPane.openCard(c)}>{picture}</button> : picture;
  };
  const memberPicture = (conversation: string, userId: string): string | null | undefined => peopleIn(conversation)?.find((m) => m.id === userId)?.avatar;

  /** What is typed and not sent in a chat that is not open: the list shows it in place of the last message. */
  function unsent(c: Conversation): string {
    if (c.id === state.openId) return '';
    const t = threads.get(c.id);
    return (t === undefined ? drafts?.load(c.id) ?? '' : t.editing === null ? t.draft : '').trim();
  }

  /** A message as a line of text: who said it (in a group, and "You:"), then its words, or what it carried. */
  function lastLine(c: Conversation, last: NonNullable<Conversation['lastMessage']>): string {
    const who = c.kind === 'announce' ? '' : last.sender.id === state.me?.id ? `${say.common.you}: ` : c.kind === 'group' ? `${last.sender.displayName}: ` : '';
    return who + (last.body !== '' ? last.body : last.sticker ? say.chat.sentSticker : last.attachment === 'image' ? say.chat.sentPicture : last.attachment === 'video' ? say.chat.sentVideo : last.attachment === 'file' ? say.chat.sentFile : '');
  }

  /** A message with its words cut to what a notification carries, here as from the server (NOT-2). */
  const noted = <T extends { body: string }>(m: T): T => ({ ...m, body: firstChars(m.body, limits().quoteChars) });

  const desktopNotes = deps.desktop === undefined ? undefined : createDesktopNotes(deps.desktop);
  /** The owner's desktop app only, once the page knows who it is for. */
  let ownerNews: ReturnType<typeof createOwnerNews> | undefined;
  const noteTitle = (c: Conversation): string => c.title ?? c.peer?.displayName ?? '';
  /** Whom you blocked (ids): the desktop app announces nothing of theirs (FRD-16). The server does so for pushes. */
  let blocked = new Set<string>();
  async function loadBlocked(): Promise<void> {
    if (desktopNotes === undefined) return;
    const result = await api.blocks();
    if (result.ok) blocked = new Set(result.data.map((p) => p.id));
  }

  /** The line a notification may show: of an encrypted message only what e2e.js allows (E2E-62). */
  function noteLine(c: Conversation, last: NonNullable<Conversation['lastMessage']> & Noted): string {
    if (last.noteWords === null || (last.noteWords === undefined && last.sealed)) return say.settings.pushPreview.nothing[1];
    return lastLine(c, last.noteWords ? { ...last, body: last.noteWords } : last);
  }

  /** The desktop app announces a message that is new here, not read, and not from a muted conversation (`desktop.ts`). */
  function announce(c: Conversation): void {
    const last = c.lastMessage;
    if (last === null || blocked.has(last.sender.id)) return;
    const line = last.call ? callPreview(last.call, state.me?.id ?? '') : noteLine(c, noted(last));
    desktopNotes?.announce(c.id, last.seq, noteTitle(c), line, c.wordsHidden === true);
  }

  /** A group's message that names you, or everyone, is announced saying so. */
  function announceNamed(c: Conversation, m: ChatMessage): void {
    desktopNotes?.announce(c.id, m.seq, noteTitle(c), lastLine({ ...c, kind: 'direct' }, noted({ ...m, attachment: m.attachments?.[0]?.kind ?? null })),
      c.wordsHidden === true, { you: namesMe(m), by: m.sender.displayName });
  }

  const namesMe = (m: ChatMessage): boolean => m.sender.id !== state.me?.id && m.deleted !== true && m.mentions?.includes(state.me?.id ?? '') === true;

  /** A new message's notification: through a mute only for one that names you, and never from someone you blocked (MSG-24). */
  async function announceNew(c: Conversation, m: ChatMessage): Promise<void> {
    const mentions = c.kind === 'group' && mentionsMe(m);
    if (!isMuted(c)) { if (mentions) announceNamed(c, m); else announce(c); return; }
    if (deps.desktop === undefined || !mentions || !namesMe(m)) return;
    const blocked = await api.blocks();
    if (blocked.ok && blocked.data.some((p) => p.id === m.sender.id)) return;
    announceNamed(c, m);
  }

  /** The messages announced for an edit that added your name, so a later change to one says nothing. */
  const editsTold = new Set<string>();

  /** An edit that names you where nothing unread did before: only you are told, and only of the mention (MSG-24). */
  function announceEdit(c: Conversation, m: ChatMessage): void {
    if (c.kind !== 'group' || m.editedAt == null || !namesMe(m) || m.seq <= c.lastReadSeq || c.mentioned === true || editsTold.has(m.id) || reading(c.id)) return;
    editsTold.add(m.id);
    c.mentioned = true;
    c.firstMentionSeq = m.seq;
    c.firstMentionId = m.id;
    void announceNew(c, m);
  }

  function announceRecall(c: Conversation, seq: number, removed: boolean): void {
    desktopNotes?.recalled(c.id, seq, noteTitle(c), c.wordsHidden === true, seq > c.lastReadSeq, removed);
  }

  /** What arrived while this page was not connected reaches it only as the list: `before` is each chat's newest message until then. */
  function announceMissed(before: Map<string, number>): void {
    for (const c of state.chats ?? []) {
      const last = c.lastMessage;
      if (last === null) continue;
      if (last.deleted) { announceRecall(c, last.seq, last.removed === true); continue; }
      const toRead = last.call ? missedByMe(last.call, state.me?.id ?? '') : last.sender.id !== state.me?.id;
      if (last.seq <= (before.get(c.id) ?? 0) || c.unread === 0 || reading(c.id)) continue;
      if (!isMuted(c)) { if (toRead) announce(c); } else if (c.mentioned === true) void announceMissedMention(c, before.get(c.id) ?? 0);
    }
  }

  /** The list does not say who was named: a muted chat with an unread mention is asked for its newest messages. */
  async function announceMissedMention(c: Conversation, after: number): Promise<void> {
    if (deps.desktop === undefined || c.kind !== 'group') return;
    const page = await api.history(c.id, undefined);
    const named = page.ok ? page.data.messages.find((m) => m.seq > Math.max(after, c.lastReadSeq) && namesMe(m)) : undefined;
    if (named !== undefined) await announceNew(c, named);
  }

  /** What the desktop app's badge counts: unread messages of conversations that are not muted, and each one marked unread. */
  const unreadTotal = (): number => (state.chats ?? []).reduce((n, c) => n + (isMuted(c) ? 0 : c.unread + (c.unread === 0 && c.markedUnread ? 1 : 0)), 0);

  /** Pinned conversations, up to four, in your order: the cards at the top of Home (the notice board is its own row). */
  const pinnedChats = (): Conversation[] => shownChats().filter((c) => c.pinned === true && c.kind !== 'announce');

  /** A card's colour: your own for it, else the shared one, else yours (no attribute: the page's own pair). */
  const lookOf = (c: Conversation): string | undefined => c.myPalette ?? c.palette ?? undefined;

  const drag = cardsDrag({
    ids: () => pinnedChats().map((c) => c.id),
    order: async (ids) => { const done = await api.orderPins(ids); if (!done.ok) { handleFailure(done); return; } await refreshList(); },
    cancelPress: () => listMenu.pressEnd(),
    timer: deps.timer,
  });

  /** The conversations in view: hidden ones are listed by the server (for a search) and left out here. */
  const shownChats = (): Conversation[] => (state.chats ?? []).filter((c) => c.hidden !== true);
  /** The conversations whose name matches what is typed above the list (all of them when nothing is typed). */
  const visibleChats = (): Conversation[] => shownChats().filter((c) => matches(c.title ?? '', state.filter));
  /** Hidden conversations whose name matches what is typed: found by a search only, never listed with nothing typed. */
  const hiddenMatches = (q: string): Conversation[] => q.trim() === '' ? [] : (state.chats ?? []).filter((c) => c.hidden === true && matches(c.title ?? '', q));

  /** The browser can say it is offline long before the socket notices (up to a minute and a half): either one shows the bar. */
  const isOffline = (): boolean => state.offline || !navigator.onLine;
  /** One bar across the whole window, above both panes, with a way to try again now. */
  const offlineBar = createOfflineBar(deps.timer, isOffline, () => update());
  const retryNow = () => live?.retryNow();
  const banner = () => {
    // The window's other places say the same (view/offline.tsx).
    noConnection$.value = offlineBar.due() ? retryNow : null;
    return <OfflineNote />;
  };

  const empty = () => (
    <div class="empty">
      <div class="big-icon">{icons.logo()}</div>
      <h2>{say.chat.emptyTitle}</h2>
      <p class="lead">{say.chat.emptyLead}</p>
      <a class="btn" href="/friends">{say.common.addFriends}</a>
    </div>
  );

  /** What stands where a message was: in your voice, or theirs (with their name in a group). */
  const recalledText = (mine: boolean, name: string | null, removed = false): string =>
    removed ? say.chat.removedLine : mine ? say.chat.recalledByYou : name === null ? say.chat.recalled : say.chat.recalledBy(name);


  /**
   * The menu of the open message: a small list beside the pointer for a mouse, a sheet at the bottom for a finger (the
   * stylesheet decides which). It floats over the thread, so opening it never moves the messages.
   */
  const menuOverlay = (t: Thread) => {
    if (state.menu === null) return null;
    const m = [...t.messages, ...t.pending].find((x) => x.id === state.menu!.id);
    if (m === undefined) return null;
    const mine = m.sender.id === state.me?.id;
    const close = () => { state.menu = null; };
    /** Escape, the shade or "Đóng": the menu moves out first (motion.ts). A choice closes it at once. */
    const dismiss = () => dismissMenu(root, close);
    const pinned = t.pins.some((p) => p.id === m.id);
    // Someone else's message in a group: its leader may remove it for everyone, and the owner when two-step sign-in is on.
    const chatIn = chatOf(m.conversationId);
    const mayRemove = !mine && chatIn?.kind === 'group' && (chatIn.role === 'leader' || (state.me?.isOwner === true && state.me.twoStep === true));
    // What can still be passed on or saved: a trimmed picture or file cannot.
    const kept = (m.attachments ?? []).filter((a) => !a.removed);
    return (
      <>
        <div key="shade" class="scrim" data-scrim="" onPointerDown={pressOnShade} onClick={() => { if (!endsHold()) dismiss(); }} />
        <div key={`menu-${m.id}`} class={`menu ${mine ? 'mine' : ''}`} role="menu" aria-label={say.chat.messageOptions} onKeyDown={(e) => { if (e.key === 'Escape') dismiss(); }}>
          {state.menu.hide ? (
            <>
              <p>{say.chat.hideQ}</p>
              <div class="ask"><button class="btn small" type="button" data-confirm-hide="" onClick={() => void hide(m)}>{say.chat.deleteForMe}</button>
                <button class="btn secondary small" type="button" data-cancel-hide="" onClick={close}>{say.common.cancel}</button></div>
            </>
          ) : state.menu.removing ? (
            <>
              <p><b>{say.chat.removeQ}</b></p>
              <p class="hint">{say.chat.removeOtherNote}</p>
              <div class="ask"><button class="btn small danger" type="button" data-confirm-remove="" onClick={() => void removeFor(m)}>{say.chat.removeForAll}</button>
                <button class="btn secondary small" type="button" data-cancel-remove="" onClick={close}>{say.common.cancel}</button></div>
            </>
          ) : state.menu.confirming ? (
            <>
              <p><b>{say.chat.removeQ}</b></p>
              <button class="mi two danger" type="button" data-confirm-recall="" onClick={() => void recall(m)}>{icons.undo()}<span><b>{say.chat.recallAll}</b><small>{say.chat.recallAllNote}</small></span></button>
              <button class="mi two" type="button" data-confirm-hide="" onClick={() => void hide(m)}>{icons.trash()}<span><b>{say.chat.deleteForMe}</b><small>{say.chat.deleteForMeNote}</small></span></button>
              <button class="btn secondary small" type="button" data-cancel-recall="" onClick={close}>{say.common.cancel}</button>
            </>
          ) : (
            <>
              <div class="emoji-row" role="group" aria-label={say.chat.react}>{EMOJI.map((e) => (
                <button key={e} class="emoji" type="button" data-react={e} aria-label={say.chat.reactWith(e)} onClick={() => void reactions.set(m, e)}>{e}</button>))}</div>
              <div class="items-grid">
                {chatOf(m.conversationId)?.kind === 'announce' ? null : <MenuItem attr="reply" icon={icons.reply()} label={say.chat.reply} run={() => composer.startReply(m)} />}
                {chatIn?.kind === 'group' && !chatIn.thread ? <MenuItem attr="reply-thread" icon={icons.threads()} label={say.threads.replyInThread} run={() => { state.menu = null; topics.ask(m.conversationId, m.id); }} /> : null}
                {m.sticker ? null : <MenuItem attr="copy" icon={icons.copy()} label={say.chat.copy} run={() => void copyText(m)} />}
                {chatOf(m.conversationId)?.kind === 'announce' && state.me?.isOwner !== true ? null : pinned
                  ? <MenuItem attr="unpin" icon={icons.pin()} label={say.chat.unpin} run={() => void setPin(m, false)} />
                  : <MenuItem attr="pin" icon={icons.pin()} label={say.chat.pin} run={() => void setPin(m, true)} />}
                {m.body === '' && !m.sticker && kept.length === 0 ? null : <MenuItem attr="forward" icon={icons.forward()} label={say.chat.forward} run={() => { state.menu = null; forward.start(m.body, kept, m.sticker ?? null); }} />}
                {m.attachments?.length === 1 && kept.length === 1 ? saveItem(kept[0]!) : null}
                {mine && !m.sticker && (!sealedChanges(m.conversationId) || m.sealed) ? <MenuItem attr="edit" icon={icons.pencil()} label={say.chat.edit} run={() => composer.startEdit(m)} /> : null}
                {mine ? <MenuItem attr="recall" icon={icons.undo()} label={say.chat.removeMessage} run={() => { state.menu = { id: m.id, confirming: true }; }} danger />
                  : <MenuItem attr="hide" icon={icons.trash()} label={say.chat.deleteForMe} run={() => { state.menu = { id: m.id, confirming: false, hide: true }; }} />}
                {!mine && deps.report !== undefined && chatIn !== undefined && chatIn.kind !== 'announce' ? <MenuItem attr="report" icon={icons.alert()} label={say.common.report} run={() => { state.menu = null; deps.report!({ name: m.sender.displayName, conversationId: m.conversationId, messageId: m.id, sealed: m.sealed,
                  canBlock: chatIn.kind === 'direct' ? chatIn.peer?.gomId != null : peopleIn(m.conversationId)?.find((p) => p.id === m.sender.id)?.isFriend === true }); }} /> : null}
                {mayRemove ? <MenuItem attr="remove" icon={icons.block()} label={say.chat.removeForAll} run={() => { state.menu = { id: m.id, confirming: false, removing: true }; }} danger /> : null}
              </div>
              <button class="btn secondary small close-menu" type="button" data-cancel-recall="" onClick={dismiss}>{say.common.close}</button>
            </>)}
        </div>
      </>
    );
  };

  /**
   * "Lưu về máy" for a message with one picture or file: a link that downloads it. The menu closes a moment later, once the click
   * has started the download (taking the link away during the click could stop it). Several at once are left to the viewer and
   * the file cards: browsers ask before letting a page download more than one file.
   */
  const saveItem = (a: Attachment) => {
    // A sealed one is saved from what this device opened; a video or file is opened first.
    if (isSealed(a) && a.kind !== 'image') return (
      <button class="mi" type="button" role="menuitem" data-save=""
        onClick={() => { state.menu = null; if (isAppFile(a.name)) choices.askAppFile(a); else if (deps.files !== undefined) void saveSealed(deps.files, a); }}>{icons.download()}<span>{say.chat.save}</span></button>
    );
    const href = isSealed(a) ? pictureSrc(deps.files, a, false) : `/api/attachments/${a.id}`;
    return typeof href !== 'string' ? null : (
      <a class="mi" role="menuitem" href={href} download={a.name} data-save=""
        onClick={() => { window.setTimeout(() => { state.menu = null; }, 0); }}>{icons.download()}<span>{say.chat.save}</span></a>
    );
  };

  /** Whether a message from someone else names you, or says "@all". */
  const mentionsMe = (m: ChatMessage): boolean => m.sender.id !== state.me?.id && m.deleted !== true && (m.mentionsAll === true || m.mentions?.includes(state.me?.id ?? '') === true);

  /** The pinned messages: the newest one stays under the header, and a button opens them all. */
  const pinBar = (t: Thread) => t.pins.length === 0 ? null : (
    <>
      <div class="pinbar" data-pinbar="">
        <button class="pin-top" type="button" data-pin-top="" onClick={() => void search.reveal(t.pins[0]!)}>
          {icons.pin()}<span class="pin-text"><b>{say.chat.pinned}</b><span>{t.pins[0]!.sticker ? say.common.sticker : clip(t.pins[0]!.body, CLIP.pin)}</span></span></button>
        {t.pins.length > 1 ? <button class="btn secondary small" type="button" data-pin-all="" aria-expanded={t.pinsOpen ? 'true' : 'false'}
          onClick={() => { t.pinsOpen = !t.pinsOpen; }}>{say.chat.pinCount(t.pins.length)}</button> : null}
      </div>
      {t.pinsOpen ? <ul class="pinlist" data-pinlist="">{t.pins.map((p) => (
        <li key={p.id}><button type="button" class="result" data-pin-item={p.id} onClick={() => void search.reveal(p)}>
          <b>{p.sender.id === state.me?.id ? say.common.you : p.sender.displayName}</b><small>{listTime(p.createdAt, deps.now())}</small>
          <span>{p.sticker ? say.common.sticker : clip(p.body, CLIP.result)}</span></button></li>))}</ul> : null}
    </>
  );


  /** A phone: opens the information page as a step in the history, so the back gesture closes it. */
  function openInfoPage(): void {
    if (state.openId === null) return;
    topics.close();
    state.infoPage = true;
    deps.nav.push(`/c/${state.openId}#info`);
    void loadPeople(state.openId); void details.load(state.openId, 'image'); void details.load(state.openId, 'file');
  }

  /** Brings the information into view: beside the thread on a wide screen the panel opens (and stays), below that the page does. */
  function showInfo(): void {
    if (typeof matchMedia !== 'function' || matchMedia('(min-width: 1200px)').matches) { topics.close(); if (!state.infoOpen) setInfo(true); return; }
    openInfoPage();
  }

  /** The page's own back button: a step back in the history, as the back gesture is (the step back closes it). */
  function backFromInfoPage(): void { deps.nav.back(); }

  /** Closed by something done on it: its step in the history becomes the conversation again, so back does not reopen it. */
  function closeInfoPage(): void {
    if (!state.infoPage) return;
    state.infoPage = false;
    if (state.openId !== null) deps.nav.replace(`/c/${state.openId}`);
  }

  function toggleInfo(): void {
    // The list of rooms or threads stands where the information does: the press puts it away and shows the information.
    if (topics.open()) { topics.close(); setInfo(true); return; }
    setInfo(!state.infoOpen);
  }

  function setInfo(open: boolean): void {
    state.infoOpen = open;
    try { localStorage.setItem('gom-info', state.infoOpen ? '1' : '0'); } catch { /* it is just not remembered */ }
    if (state.infoOpen && state.openId !== null) { void loadPeople(state.openId); void details.load(state.openId, 'image'); void details.load(state.openId, 'file'); }
  }

  async function loadPeople(of: string): Promise<void> {
    const id = home(of);
    if (chatOf(id)?.kind !== 'group' || state.people.has(id)) return;
    const result = await api.groupMembers(id);
    if (!result.ok) return;
    state.people = new Map(state.people).set(id, result.data);
  }

  /** Someone joined, left or got a role, or a request came: the open group is asked again, the others when next opened. */
  function peopleMayHaveChanged(): void {
    const id = state.openId;
    state.people = new Map([...state.people].filter(([key]) => key === id));
    if (id === null || chatOf(id)?.kind !== 'group') return;
    void api.groupMembers(id).then((result) => { if (result.ok) { state.people = new Map(state.people).set(id, result.data); infoPane.stale(); } });
  }

  /** A group's information: its own pane (members, changes in place), with the shared pieces handed in. */
  const infoPane = createInfoPane({
    root, api, held, update, openCard: (id) => personCard.open(id),
    members: (id) => state.people.get(id), setMembers: (id, m) => { state.people = new Map(state.people).set(id, m); },
    refreshList: () => refreshList(), showInfo, ...(deps.report === undefined ? {} : { report: (c: Conversation) => deps.report!({ name: c.title ?? '', conversationId: c.id, canBlock: false }) }), block: (c) => personCard.askBlock(c.peer!.id), leave: (id) => leaveGroup(id), outside: (close) => outside(close),
    picture: (c) => <ChatAvatar c={c} big />, subline: (c) => c.kind === 'announce' ? say.chat.announcementsSub : details.peerLine(c),
    actions: (c) => details.actions(c), pins: () => details.pins(), media: (c) => details.media(c.id), disappear: (c) => details.disappear(c),
    safety: (c) => c.kind === 'group' ? keysOf(c.id, 'members') : details.safety(c),
    safetyLabel: (c) => c.kind === 'group' ? (deps.sealedChats?.isSealed(c.id) ? null : undefined) : deps.safety === undefined || !sealedOnly(c.id) ? undefined : details.safetyLabel(c),
    disband: (id) => disbandGroup(id),
  });

  function threadPane() {
    const c = chatOf(state.openId);
    if (state.openId === null) return <section key="none" class="thread-pane none"><div class="empty welcome"><div class="big-icon">{icons.logo()}</div><h2>Gom</h2><p class="lead">{say.chat.pickOne}</p></div></section>;
    if (state.chats !== null && c === undefined) return (
      <section key="missing" class="thread-pane">
        <header class="th-head"><a class="ib back" href="/" aria-label={say.common.back} onClick={onBack}>{icons.back()}</a></header>
        <div class="empty"><p class="lead">{say.chat.chatNotFound}</p></div>
      </section>
    );
    const t = threadOf(state.openId);
    // A first unread message further back than what is loaded has no divider: it would stand above the oldest row, and be jumped to.
    const unreadLoaded = !t.hasMore || (t.messages[0]?.seq ?? 0) <= t.lastReadAtOpen + 1;
    const items = buildThread(t.messages, c?.kind === 'announce' ? '' : state.me?.id ?? '', t.lastReadAtOpen, unreadLoaded ? t.unreadAtOpen : 0, deps.now(), t.pending);
    // Worked out once a drawing, not once a message: seenText looks through the whole thread.
    const group = c?.kind === 'group', seen = messages.seenText(t, group), tick = messages.tickOf(t, c);
    const head = {
      toMention: state.mentionAt.has(c?.id ?? '') ? () => { const at = state.mentionAt.get(state.openId!); state.mentionAt = without(state.mentionAt, state.openId!); if (at !== undefined) void search.reveal({ id: at.id, conversationId: state.openId! }); } : null,
      older: t.hasMore ? { loading: t.loading, load: () => void loadOlder(state.openId!) } : null,
    };
    return (
      <section key="thread" class="thread-pane" data-palette={c ? lookOf(c) : undefined} onDragOver={(e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); }}
        onDrop={(e) => { if (e.dataTransfer?.files.length) { e.preventDefault(); tray.add(state.openId!, [...e.dataTransfer.files]); } }}>
        <header class="th-head">
          <a class={`ib back ${c?.thread ? 'keep' : ''}`} href={c?.thread ? `/c/${c.thread.group}` : '/'} aria-label={say.common.back}
            onClick={c?.thread ? (e) => { e.preventDefault(); open(c.thread!.group); } : onBack}>{icons.back()}</a>
          {c?.thread ? null : headAvatar(c)}
          {c?.thread ? <div class="th-title thread-title"><b>{c.title}</b><small>{chatOf(c.thread.group)?.title}</small></div>
            : c?.peer ? <button class="th-title as-link" type="button" data-peer-card="" aria-label={say.chat.seeInfo(c.title ?? '')} onClick={() => personCard.open(c.peer!.id)}>
              <b>{c.title ?? '…'}</b><small>{details.peerLine(c)}</small></button>
            : c?.kind === 'group' ? <button class="th-title as-link" type="button" data-group-info="" aria-label={say.chat.groupInfo} onClick={() => infoPane.openCard(c)}>
              <b>{c.title ?? '…'}</b><small>{say.common.members(c.memberCount ?? 0)}</small></button>
            : <div class="th-title"><b>{c?.title ?? '…'}</b>{c?.kind === 'announce' ? <small>{say.chat.announcementsSub}</small> : null}</div>}
          {c?.disappearSeconds ? <span class="th-timer" role="img" data-disappear-on="" aria-label={say.chat.disappearIn(say.chat.lasts(c.disappearSeconds))}
            title={say.chat.disappearIn(say.chat.lasts(c.disappearSeconds))}>{icons.clock()}</span> : null}
          {messages.callable(c) ? <button key="call" class="ib" type="button" data-call-start="" aria-label={say.calls.call} title={say.calls.call} onClick={() => messages.callIn(c)}>{icons.call()}</button> : null}
          {messages.callable(c) && deps.calls?.video() === true ? <button key="video" class="ib" type="button" data-video-start="" aria-label={say.calls.videoCall} title={say.calls.videoCall} onClick={() => messages.callIn(c, true)}>{icons.videoCam()}</button> : null}
          {c?.thread && (c.thread.startedBy === state.me?.id || c.role === 'leader' || c.role === 'deputy') ? <button class="ib" type="button" data-close-thread=""
            aria-label={c.thread.closed ? say.threads.reopen : say.threads.close} title={c.thread.closed ? say.threads.reopen : say.threads.close}
            onClick={() => void topics.setClosed(c, !c.thread!.closed)}>{c.thread.closed ? icons.unlock() : icons.lock()}</button> : null}
          {c?.kind === 'group' && !c.thread && deps.rooms !== undefined ? <button class="ib" type="button" data-rooms="" aria-label={say.rooms.title} title={say.rooms.title}
            aria-expanded={topics.showing() === 'rooms' ? 'true' : 'false'} onClick={() => { if (topics.showing() !== 'rooms') void deps.rooms!.load(c.id); topics.toggle('rooms'); }}>{icons.headphones()}</button> : null}
          {c?.kind === 'group' ? <button class="ib threads-btn" type="button" data-threads="" aria-label={say.threads.title} title={say.threads.title}
            aria-expanded={topics.showing() === 'threads' ? 'true' : 'false'} onClick={() => { if (topics.showing() !== 'threads') void topics.load(home(c.id)); topics.toggle('threads'); }}>
            {icons.threads()}{topics.unread(home(c.id)) > 0 ? <span class="badge">{Math.min(99, topics.unread(home(c.id)))}</span> : null}</button> : null}
          {c === undefined ? null : (
            <>
              <button class="ib wide" type="button" data-search="" aria-label={say.chat.searchIn} aria-expanded={search.isOpen() ? 'true' : 'false'} onClick={() => search.toggle()}>{icons.search()}</button>
              {c.thread ? null : <><button class="ib wide" type="button" data-mute="" aria-pressed={isMuted(c) ? 'true' : 'false'}
                aria-label={isMuted(c) ? say.chat.unmuteAgain : say.common.mute} onClick={() => choices.bell(c)}>{isMuted(c) ? icons.bellOff() : icons.bell()}</button>
              <button class="ib info-btn" type="button" data-info="" aria-label={say.chat.info} title={say.chat.info} aria-pressed={state.infoOpen && !topics.open() ? 'true' : 'false'} onClick={toggleInfo}>{icons.info()}</button>
              <button class="ib info-page-btn" type="button" data-info-page-open="" aria-label={say.chat.info} title={say.chat.info} onClick={openInfoPage}>{icons.info()}</button></>}
            </>)}
        </header>
        {search.view()}
        {pinBar(t)}
        <div key="backdrop" class="backdrop" data-pattern={c?.myPattern ?? c?.pattern ?? storedPattern()}>
          <div class="msgs" onScroll={(e) => onScroll(state.openId!, e.currentTarget)}>{messages.content(items, head, group, seen, tick, c && deps.sealedChats?.lines(c.id, t.messages, !t.hasMore))}</div>
          {state.copyNote === null ? null : <div class="copy-note" role="status" data-copy-note="">{state.copyNote.text}</div>}
          {c === undefined ? null : typing.line(c.id, c.kind)}
        </div>
        {menuOverlay(t)}
        {viewer.view()}
        {t.stick ? null : <button key="to-end" class="toend" type="button" data-to-end="" aria-label={say.chat.toLatest} onClick={() => toLatest(t)}>{icons.down()}</button>}
        {t.below > 0 ? <button key="jump" class="jump" type="button" data-jump-bottom="" onClick={() => toLatest(t)}>{icons.down()}<span>{say.chat.newBelow(t.below)}</span></button> : null}
        {forward.view()}
        {personCard.view()}
        {stickerPack.view()}
        {mentions.view()}
        {c?.thread?.closed ? <p class="closed-note" role="status" data-thread-closed="">{say.threads.closedNote}</p>
          : c?.peer?.deleted ? <p class="closed-note" role="status" data-peer-deleted="">{say.chat.peerDeletedNote}</p>
          : c?.kind === 'announce' && state.me?.isOwner !== true ? <p class="closed-note" role="status" data-owner-only="">{say.chat.ownerOnlyPost}</p> : <>{c?.kind === 'group' ? keysOf(home(c.id), 'bar') : c && sealedOnly(c.id) ? <>{keysOf(c.id, 'bar')}{safety.bar(c)}</> : null}{composer.view(state.openId)}</>}
      </section>
    );
  }

  /** What the list shows: with something typed above it, what it finds by name: friends (their conversations, then friends not written to
   * yet), then groups, then hidden conversations. Messages are searched inside a conversation only. Null when nothing matches. */
  const listShown = (): ListShown | null => {
    if (state.filter.trim() === '') {
      const unread = listFilter.unread();
      if (unread !== null) return { kind: 'unread', chats: unread };
      return {
        kind: 'home', pinned: pinnedChats(),
        board: shownChats().filter((c) => c.kind === 'announce'),
        rest: shownChats().filter((c) => c.kind !== 'announce' && c.pinned !== true),
      };
    }
    const shown = visibleChats();
    const directs = shown.filter((c) => c.kind === 'direct');
    const groups = shown.filter((c) => c.kind === 'group' || c.kind === 'announce');
    const talkedTo = new Set((state.chats ?? []).map((c) => c.peer?.gomId).filter((g) => g !== undefined));
    const others = (state.friends ?? []).filter((f) => !talkedTo.has(f.gomId) && matches(`${f.displayName} ${f.gomId}`, state.filter));
    const hidden = hiddenMatches(state.filter);
    return directs.length === 0 && others.length === 0 && groups.length === 0 && hidden.length === 0 ? null : { kind: 'found', directs, others, groups, hidden };
  };

  const listContext = (): ListContext => ({
    me: () => state.me?.id, now: () => deps.now(), openId: state.openId, isMuted, unsent, lastLine, recalled: recalledText,
    onRow: onRowClick, menu: listMenu, drag, chatWith: (gomId) => void chatWith(gomId),
  });

  const listView = () => {
    const shown = listShown();
    if (shown === null) return <p class="hint nomatch" data-no-match="">{say.chat.noChatsFound}</p>;
    if (shown.kind === 'unread' && shown.chats.length === 0) return <p class="hint nomatch" data-no-unread="">{say.chat.noUnread}</p>;
    return <div class="items"><ChatList shown={shown} list={listContext()} /></div>;
  };

  const view = () => {
    const open = state.openId === null ? undefined : chatOf(state.openId);
    return (
      <div class="chat" data-pane={state.openId === null ? 'list' : 'thread'} data-infostate={(state.infoOpen || topics.open()) && state.openId !== null ? 'open' : 'closed'}>
        {banner()}
        <section class="list-pane">
          <header class="bar">
            <a class="brand" href="/" aria-label={say.chat.home} onClick={onHome}>{icons.logo()}<span>Gom</span></a>
          </header>
          <div class="list-tools">
            <div key="find" class="list-find">
              {state.chats === null || state.chats.length === 0 ? null : (
                <div key="search" class="searchfield input list-search">{icons.search()}
                  <input type="search" name="filter" aria-label={say.common.searchChats} placeholder={say.common.search} autocomplete="off" maxlength={limits().nameChars}
                    value={state.filter} onInput={(e) => { state.filter = e.currentTarget.value; loadFriends(); }}
                    onKeyDown={(e) => { if (e.key === 'Escape') { state.filter = ''; } }} /></div>)}
              {plusMenu.button()}
            </div>
            {state.chats === null || state.chats.length === 0 || state.filter.trim() !== '' ? null : <div key="filter" class="list-filter">{listFilter.control()}</div>}
          </div>
          {deps.keysMissing === undefined ? null : (
            <div class="pushbar" role="status" data-keys-bar="">
              <span>{say.keys.missingBar}</span>
              <button class="btn small" type="button" onClick={deps.keysMissing}>{say.keys.enterNow}</button>
            </div>)}
          {accountNotices.view()}
          {pushOffer.view()}
          <ErrorBox failure={state.error} />
          {state.notice === '' ? null : <p key="note" class="note" role="status">{state.notice}</p>}
          {state.me === null || state.chats === null ? null : shownChats().length === 0 && state.filter === '' ? empty() : listView()}
          <TabBar active="chats" badge={notices.badge()} onChats={onHome} />
        </section>
        {threadPane()}
        {open !== undefined && state.infoOpen && !topics.open() ? details.panel(open, threadOf(state.openId!)) : null}
        {topics.view(state.openId === null ? undefined : home(state.openId))}
        {open !== undefined && state.infoPage ? details.sheet(open, threadOf(state.openId!)) : null}
        {listMenu.view()}
        {plusMenu.view()}
        {state.openId === null ? personCard.view() : null}
        {choices.muteView()}
        {open?.kind === 'group' ? infoPane.overlays(open) : null}
        {choices.appFileView()}
        {forward.shareView()}
        {choices.lookView()}
        {listMenu.undoView()}
        {notices.view()}
      </div>
    );
  };

  /** What the app was last told is being looked at. */
  let told: string | null | undefined;
  function tellViewing(): void {
    const now = state.openId !== null && deps.visible() ? state.openId : null;
    if (now === told) return;
    told = now;
    deps.viewing?.(now);
  }

  /** A drawing that has been asked for and not yet made. */
  let waiting = false;
  /** Draws the page once the code that changed something is done, however much it changed. */
  function update(): void {
    if (waiting) return;
    waiting = true;
    queueMicrotask(() => { if (waiting) draw(); });
  }

  /** Draws the page now. */
  function draw(): void {
    waiting = false;
    dropExpired();
    render(view(), root);
    tellViewing();
    deps.desktop?.unread(unreadTotal());
    const asked = wantCard && state.openId !== null ? chatOf(state.openId) : undefined;
    if (asked?.kind === 'group') { wantCard = false; deps.nav.replace(`/c/${asked.id}`); infoPane.openCard(asked); return; }
    const wanted = wantAction !== null && state.openId !== null ? chatOf(state.openId) : undefined;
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
    if (state.openId !== null) scroller.drawn(state.openId, threadOf(state.openId));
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
    letGoOfPictures();
  }

  /** Lets go of the opened pictures that no message, list or chosen file here holds any more (E2E-80). */
  function letGoOfPictures(): void {
    if (deps.files === undefined) return;
    const held = new Set<string>();
    const add = (all: readonly (Attachment | undefined)[] | null | undefined) => { for (const a of all ?? []) if (a !== undefined && a.removed !== true) held.add(a.id); };
    for (const [id, t] of threads) {
      // A chat this person is no longer in: nothing of it stays (E2E-80).
      if (state.chats !== null && chatOf(id) === undefined) continue;
      for (const m of [...t.messages, ...t.pending]) if (m.deleted !== true) add(m.attachments);
      add(t.tray.map((i) => i.attachment));
    }
    add(details.held());
    deps.files.keep(held);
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
    closing();
    const leaving = state.openId;
    // Drawn at once: a phone's slide takes its picture of the page as this returns.
    const close = () => { if (state.openId === leaving) { state.openId = null; draw(); } };
    if (leaving === null) close(); else slideThread('out', close);
  }

  /** The Gom button: back to the start of the app (the list, nothing open). Already there, it does nothing. */
  function onHome(e: MouseEvent): void {
    if (state.openId === null) { if (!(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) e.preventDefault(); return; }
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
    scroller.toEnd();
  }

  function onScroll(id: string, box: HTMLElement): void {
    const t = threadOf(id);
    // The old rows go only once the reader rests at the end: taking them during a fling moves the list under it.
    scroller.scrolled(t, box, () => trimAtBottom(t));
    if (t.stick) t.below = 0;
    // The arrow to a mention goes once that message has come into view.
    const at = state.mentionAt.get(id);
    const target = at === undefined ? null : box.querySelector<HTMLElement>(`[data-msg="${at.id}"]`);
    if (target !== null) {
      const [row, view] = [target.getBoundingClientRect(), box.getBoundingClientRect()];
      if (row.bottom > view.top && row.top < view.bottom) state.mentionAt = without(state.mentionAt, id);
    }
    if (t.stick) markRead(id);
  }

  function open(id: string): void {
    deps.nav.push(`/c/${id}`);
    if (state.openId === null) slideThread('in', () => show(id)); else show(id);   // from the list, a phone slides the conversation in
  }

  /** The open conversation is going: a recording made in it is thrown away, and its search closes. */
  function closing(): void {
    voice.cancel();
    search.close();
  }

  /** Makes this conversation the open one: starts loading it, and remembers what was unread now. */
  function show(id: string): void {
    if (state.openId !== id) search.close();
    if (voice.current() !== null && voice.current()!.conversation !== id) voice.cancel();
    state.openId = id;
    const t = threadOf(id);
    const c = chatOf(id);
    if (c?.hidden) listMenu.unhide(c);
    if (c !== undefined) { t.lastReadAtOpen = c.lastReadSeq; t.unreadAtOpen = c.unread; }
    if (c?.mentioned && c.firstMentionId) state.mentionAt = new Map(state.mentionAt).set(id, { id: c.firstMentionId }); else state.mentionAt = without(state.mentionAt, id);
    t.stick = true;
    t.jump = t.unreadAtOpen > 0;
    t.below = 0;
    picker.close();
    draw();   // at once: a phone's slide takes its picture of the page as this returns
    deps.clearNotifications?.(id);
    if (!t.loaded) void loadHistory(id);
    else if (behind.delete(id)) catchUp(id);
    // A 1:1 conversation's info panel lists the groups you share: that comes from the person's card, asked for as it opens.
    if (c?.peer && !personCard.has(c.peer.id)) void personCard.load(c.peer.id);
    markRead(id);
    if (deps.encrypted === true && isDirect(id)) void safety.load(id);
    void deps.sealedChats?.open(home(id));
    topics.close();
    // A group's threads are asked for as it, or one of them, opens: their lines and the header's count come from the list.
    if (c?.thread || c?.threads?.length) void topics.load(home(id));
    if (state.infoOpen) { void details.load(id, 'image'); void details.load(id, 'file'); }
    // A group's members are asked for when it opens: the side panel lists them, and the thread shows their pictures.
    void loadPeople(id);
  }

  // ---- loading

  /** The first page of a conversation being asked for, so something waiting for it (going to a found message) waits for the same one. */
  const historyLoads = new Map<string, Promise<void>>();

  /** Messages heard of while a page of their conversation was on its way: its answer may be from before them. */
  const meanwhile = new Map<string, Array<{ message: ChatMessage; recalled: boolean }>>();

  /** Puts what arrived during a load on top of its answer. */
  function applyMeanwhile(id: string, t: Thread): void {
    for (const { message, recalled } of meanwhile.get(id) ?? []) t.messages = mergeChange(t.messages, message, recalled, !t.hasMore);
    meanwhile.delete(id);
  }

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
    meanwhile.set(id, []);
    const result = await api.history(id, undefined);
    t.loading = false;
    if (!result.ok) { meanwhile.delete(id); handleFailure(result); return; }
    t.messages = mergeMessages(t.messages, result.data.messages);
    t.hasMore = result.data.hasMore;
    applyMeanwhile(id, t);
    t.cursor = Math.max(t.cursor, result.data.lastSeq);
    t.loaded = true;
    markRead(id);
    void receipts.fetch(id);
    void refreshPins(id);
  }

  /** The page before the oldest one here; with `to`, everything back to that message at once (a jump: one answer, one drawing). */
  async function loadOlder(id: string, to?: string): Promise<void> {
    const t = threadOf(id);
    const oldest = t.messages[0]?.seq;
    if (t.loading || oldest === undefined) return;
    t.loading = true;
    meanwhile.set(id, []);
    const result = await api.history(id, oldest, to);
    t.loading = false;
    if (!result.ok) { meanwhile.delete(id); handleFailure(result); return; }
    t.messages = mergeMessages(result.data.messages, t.messages);
    t.hasMore = result.data.hasMore;
    applyMeanwhile(id, t);
    t.stick = false;
    scroller.keepPlace();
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
    const first = state.chats === null;
    const before = new Map((state.chats ?? []).map((c) => [c.id, c.lastMessage?.seq ?? 0]));
    state.chats = result.data.map((c) => followed(named(c)));
    receipts.listed(state.chats);
    // Read on another device while this one was away: its notification may still be up here.
    for (const c of state.chats) {
      if (c.unread === 0) deps.clearNotifications?.(c.id, true);
      // The list leaves threads out: a group's are known read only once none the person follows is unread.
      if (c.threadUnread === 0) for (const thread of c.threads ?? []) deps.clearNotifications?.(thread, true);
    }
    if (!first) announceMissed(before);
    state.error = null;
    // Removed from the chat being recorded in.
    const recording = voice.current();
    if (recording !== null && chatOf(recording.conversation) === undefined) voice.cancel();
    // An address that opens the page on a conversation that is not here (a typo, an old link, one left long ago) is no place to stay: the list, and the address says so.
    // (One that goes while it is open says so instead, as a group that ended.)
    if (first && state.openId !== null && chatOf(state.openId) === undefined) { state.openId = null; deps.nav.replace('/'); }
    // What was left unsent goes back once, when the conversations are first known, whichever request brought them: before that
    // nothing can tell which it may still go to, and nothing can have been written that it would repeat.
    if (first) outbox.restore();
  }

  function handleFailure(failure: Failure): void {
    if (failure.error === 'unauthorized') { go('/sign-in'); return; }
    state.error = failure;
  }

  // ---- reading and the list

  /** Read means: this conversation is open, the window is in front, and its newest message is on screen. */
  const reading = (id: string): boolean => id === state.openId && deps.visible() && (threadOf(id).stick || scroller.nearEnd());

  /** Asks for what a thread already loaded has missed. */
  function catchUp(id: string): void {
    const t = threadOf(id);
    syncFrom(id, t.cursor);
    void prune(id);
    void receipts.fetch(id);
    void refreshPins(id);
  }

  /** Takes away what the server no longer gives of the newest page: a message deleted, trimmed or run out while this page was away
   * says so to nobody who was not listening, and what a sync brings only adds. */
  async function prune(id: string): Promise<void> {
    const result = await api.history(id);
    const t = threads.get(id);
    if (!result.ok || t === undefined || !t.loaded) return;
    const { messages, hasMore, lastSeq } = result.data;
    const there = new Set(messages.map((m) => m.id));
    const from = hasMore ? Math.min(...messages.map((m) => m.seq)) : 0;
    // One that came since this answer was made stays.
    const gone = t.messages.filter((m) => m.seq >= from && m.seq <= lastSeq && !there.has(m.id));
    for (const m of gone) drop(id, m.id);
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
    if (c.thread) topics.read(id, newest);
    c.unread = 0;
    c.markedUnread = false;
    c.mentioned = false;
    c.firstMentionSeq = null;
    c.firstMentionId = null;
    void api.markRead(id, newest);
  }

  /** Takes an event into the thread and the list. Safe to apply twice: the second time changes nothing. `caughtUp`: it is from a sync answer. */
  function apply(conversation: string, event: ChatEvent, caughtUp = false): void {
    const message = event.message;
    // The server has it, however this page hears of it (its own answer may have been lost): it is not unsent any more.
    if (message.sender.id === state.me?.id && message.clientId) outbox.done(message.clientId);
    const c = chatOf(conversation);
    if (c === undefined) { if (state.chats !== null) void refreshList(); return; }

    // A message taken back leaves the viewer (if its picture was the one shown, the viewer is gone); the others keep their place.
    if (event.kind === 'deleted') { viewer.changed(conversation); announceRecall(c, message.seq, message.removed === true); }

    details.follow(conversation, event);

    // Someone else's message is on this device now, whether or not anyone looks at it.
    if (event.kind === 'created' && c.kind !== 'announce' && message.sender.id !== state.me?.id) receipts.have(conversation, event.seq);

    const t = threads.get(conversation);
    if (t !== undefined) {
      const had = t.cursor;
      t.pending = t.pending.filter((p) => p.clientId !== message.clientId);
      // The message being answered was taken back: there is nothing left to answer.
      if (event.kind === 'deleted' && t.replying?.id === message.id) t.replying = null;
      if (event.kind === 'deleted' && t.editing?.id === message.id) composer.endEdit(conversation);
      if (event.kind === 'updated' && t.pins.some((p) => p.id === message.id)) void refreshPins(conversation);
      const had2 = t.messages.length;
      meanwhile.get(conversation)?.push({ message, recalled: event.kind === 'deleted' });
      t.messages = event.kind === 'created' ? mergeMessages(t.messages, [message]) : mergeChange(t.messages, message, event.kind === 'deleted', t.loaded && !t.hasMore);
      // Something new from someone else while you are reading further up: say so, and offer the way down.
      if (event.kind === 'created' && t.loaded && !t.stick && t.messages.length > had2 && message.sender.id !== state.me?.id && !message.notice && conversation === state.openId) t.below++;
      if (event.kind === 'created' && t.loaded && t.messages.length > had2 && message.sender.id !== state.me?.id && !message.notice && conversation === state.openId) {
        state.fresh = new Set(state.fresh).add(message.id);
        deps.timer.set(() => { state.fresh = new Set([...state.fresh].filter((x) => x !== message.id)); }, 600);
      }
      // A number is missing: ask the server to fill in from the last step we knew of. A sync answer's gaps are what the server does not have.
      if (!caughtUp && t.loaded && event.seq > had + 1) syncFrom(conversation, had);
      t.cursor = Math.max(t.cursor, event.seq);
      trimAtBottom(t);
    }

    if (event.seq > c.lastSeq) {
      c.lastSeq = event.seq;
      if (event.kind === 'deleted') {
        // A message taken back: the preview says so if it was the last one, and it is no longer something to read.
        if (c.lastMessage?.seq === message.seq) c.lastMessage = { ...c.lastMessage, body: '', deleted: true, ...(message.removed ? { removed: true } : {}) };
        if (message.seq > c.lastReadSeq && message.sender.id !== state.me?.id && c.unread > 0) c.unread--;
      } else if (event.kind === 'updated') {
        announceEdit(c, message);
        // The same message changed (its reactions, its words): the preview follows its words, nothing else about the list moves.
        if (c.lastMessage?.seq === message.seq) c.lastMessage = { ...c.lastMessage, body: firstChars(message.body, limits().listPreviewChars) };
      } else if (!message.notice || message.notice.call) {   // a notice says what happened; it is not what was last said, and nothing to read (a call is both)
        const call = message.notice?.call ?? null;
        const { sealed, noteWords } = message as Shown;
        c.lastMessage = {
          ...(sealed ? { sealed } : {}), ...(noteWords === undefined ? {} : { noteWords }),
          seq: message.seq, body: firstChars(message.body, limits().listPreviewChars),
          createdAt: message.createdAt, sender: message.sender, deleted: message.deleted === true, removed: message.removed === true, attachment: message.attachments?.[0]?.kind ?? null, sticker: message.sticker ?? null, call,
        };
        const toRead = call ? missedByMe(call, state.me?.id ?? '') : message.sender.id !== state.me?.id && message.deleted !== true;
        const seen = reading(conversation);
        if (toRead && !seen) c.unread++;
        if (toRead && !seen) void announceNew(c, message);
        // Its notification may be on screen already: it is being read here.
        if (toRead && seen) deps.clearNotifications?.(conversation);
        if (toRead && mentionsMe(message)) {
          // Not yet read: the list marks it; and in the thread, if you are reading further up, the arrow takes you to it.
          if (!seen) { c.mentioned = true; c.firstMentionSeq ??= message.seq; c.firstMentionId ??= message.id; }
          if (conversation === state.openId && deps.visible() && !threadOf(conversation).stick && !state.mentionAt.has(conversation)) state.mentionAt = new Map(state.mentionAt).set(conversation, { id: message.id });
        }
        c.hidden = false;   // something new was said: a hidden conversation is back, as the server has it
        state.chats = [followed(c), ...(state.chats ?? []).filter((x) => x !== c)];
      }
    }
    if (conversation === state.openId) markRead(conversation);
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
      if (id === state.openId) void loadHistory(id);
    }
    if (id === state.openId && state.infoOpen) { void details.load(id, 'image'); void details.load(id, 'file'); }
  }

  // ---- muting

  /** Muted now: until turned back on, or for a while that has not ended yet (it ends by itself, also while the page is open). */
  function isMuted(c: Conversation): boolean {
    return c.muted === true && (c.mutedUntil == null || Date.parse(c.mutedUntil) > deps.now().getTime());
  }

  // ---- opening the menu without the button

  /** Takes a conversation out of the list; with `thread`, what this page holds of its messages goes too. */
  function forget(id: string, thread: boolean): void {
    state.chats = (state.chats ?? []).filter((x) => x.id !== id);
    if (thread) { const t = threads.get(id); if (t !== undefined) { t.messages = []; t.pins = []; t.hasMore = false; t.loaded = false; } details.forget(id); }
    if (state.openId === id) { closing(); deps.nav.push('/'); state.openId = null; }
  }

  /** Puts the open menu where it was asked for, after drawing (`menu.ts`). */
  function placeMenu(): void {
    placeMenuAt(root.querySelector<HTMLElement>(listMenu.isOpen() ? '.menu[data-conversation-menu]' : '.menu'), listMenu.isOpen() ? listMenu.at() : state.menu?.at);
  }

  // ---- pinned messages

  async function refreshPins(id: string): Promise<void> {
    const result = await api.pins(id);
    if (!result.ok) return;   // a nicety: without it the bar just does not show
    const t = threadOf(id);
    t.pins = result.data.pins;
    if (t.pins.length <= 1) t.pinsOpen = false;
  }

  async function setPin(m: Shown, on: boolean): Promise<void> {
    state.menu = null;
    const result = on ? await api.pin(m.conversationId, m.id) : await api.unpin(m.conversationId, m.id);
    if (!result.ok) { state.error = result; return; }
    state.error = null;
    await refreshPins(m.conversationId);
  }

  // ---- answering and copying

  async function copyText(m: Shown): Promise<void> {
    state.menu = null;
    let text: string;
    try { await navigator.clipboard.writeText(m.body); text = say.chat.copied; } catch { text = say.chat.copyFailed; }
    if (state.copyNote !== null) deps.timer.clear(state.copyNote.timer);
    state.copyNote = { text, timer: deps.timer.set(() => { state.copyNote = null; }, COPY_NOTE_MS) };
  }


  /** The group is no longer yours (you left it, or it was ended): out of the list, and back to the list. */
  function groupGone(id: string): void {
    state.chats = (state.chats ?? []).filter((c) => c.id !== id);
    closing();
    deps.nav.push('/');
    state.openId = null;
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
    if (state.filter.trim() === '') { state.friends = null; return; }
    if (state.friends !== null) return;
    state.friends = [];
    void api.friends().then((result) => {
      if (!result.ok || state.filter.trim() === '') return;
      state.friends = result.data.friends;
    });
  }

  /** A friend found by the search, not written to yet: their conversation, made now, opened, and the search done. */
  async function chatWith(gomId: string): Promise<void> {
    const result = await api.openDirect(gomId);
    if (!result.ok) { handleFailure(result); return; }
    state.filter = '';
    state.friends = null;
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
      if (t.editing?.id === messageId) composer.endEdit(conversation);
    }
    if (state.menu?.id === messageId) state.menu = null;
    search.forget(messageId);
    void refreshList();
  }

  async function hide(m: Shown): Promise<void> {
    const result = await api.hideMessage(m.conversationId, m.id);
    state.menu = null;
    if (!result.ok) { state.error = result; return; }
    state.error = null;
    drop(m.conversationId, m.id);
  }

  // ---- taking a message back

  async function recall(m: Shown): Promise<void> {
    const result = await api.recall(m.conversationId, m.id);
    state.menu = null;
    if (!result.ok) { state.error = result; return; }
    state.error = null;
    // Show it at once. The server's own "deleted" event follows and changes nothing more.
    const t = threads.get(m.conversationId);
    if (t !== undefined) t.messages = mergeMessages(t.messages, [{ ...m, body: '', deleted: true }]);
    const c = chatOf(m.conversationId);
    if (c?.lastMessage?.seq === m.seq) c.lastMessage = { ...c.lastMessage, body: '', deleted: true };
  }

  async function removeFor(m: Shown): Promise<void> {
    const result = await api.removeMessage(m.conversationId, m.id);
    state.menu = null;
    if (!result.ok) { state.error = result; return; }
    state.error = null;
    const t = threads.get(m.conversationId);
    if (t !== undefined) t.messages = mergeMessages(t.messages, [{ ...m, body: '', deleted: true, removed: true }]);
    const c = chatOf(m.conversationId);
    if (c?.lastMessage?.seq === m.seq) c.lastMessage = { ...c.lastMessage, body: '', deleted: true, removed: true };
  }

  // Back from Contacts or Settings: the name, picture or read receipts may have been changed there.
  root.addEventListener(SHOWN, () => void api.me().then((result) => { if (result.ok) { state.me = result.data; update(); } }));

  deps.shares?.onShare((share) => forward.share(share));
  // A notification was clicked. From Contacts or Settings the chats come to the front first, or the chat would open unseen.
  deps.desktop?.onOpen((id) => {
    if (id === REQUESTS_NOTE) { go('/friends'); return; }
    const owners = OWNER_NOTES[id];
    if (owners !== undefined) { go(owners); return; }
    if (id === ACCOUNT_NOTE) { if (deps.showChat?.('/') !== true && state.openId !== null) { deps.nav.push('/'); toList(); } return; }
    if (chatOf(id) !== undefined && deps.showChat?.(`/c/${id}`) !== true) open(id);
  });

  // A keyboard's picture goes where a pasted one would: into the open conversation, only while its message box has the focus.
  deps.keyboardImages?.((file) => {
    if (state.openId === null) return;
    const box = root.querySelector('textarea[name="message"]');
    if (box === null || root.ownerDocument.activeElement !== box) return;
    tray.add(state.openId, [file]);
  });

  // ---- disappearing messages

  /** Takes away the messages whose time is up (the server deletes them too, within half a minute), and pins of them. */
  function dropExpired(): void {
    const now = deps.now().getTime();
    const gone = (m: { expiresAt?: string | null }) => m.expiresAt != null && Date.parse(m.expiresAt) <= now;
    for (const [conversation, t] of threads) {
      const dropped = new Set(t.messages.filter(gone).map((m) => m.id));
      if (dropped.size > 0) {
        for (const id of dropped) details.removed(conversation, id);
        // An answer outlives what it quotes: the quoted words go with their message (MSG-12, MSG-46).
        t.messages = t.messages.filter((m) => !gone(m)).map((m) => (m.reply && dropped.has(m.reply.id) ? { ...m, reply: { id: m.reply.id, sender: null, snippet: null } } : m));
        if (t.replying !== null && dropped.has(t.replying.id)) t.replying = null;
      }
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

  // ---- start

  const handlers: LiveHandlers = {
    call: (frame) => deps.calls?.frame(frame),
    rooms: (group) => deps.rooms?.changed(group),
    room: (frame) => deps.rooms?.frame(frame),
    state(connected) {
      state.offline = !connected;
      update();
      if (!connected) return;
      deps.calls?.resync();
      deps.rooms?.resync();
      for (const [id, t] of threads) if (t.loaded && id !== state.openId) behind.add(id);
      askedFrom.clear();
      outbox.retryAll();
      void notices.refresh(false);   // a request may have come while this page was away: the push told of it, the badge catches up
      void accountNotices.refresh();
      void ownerNews?.refresh();
      void refreshList().then(() => {
        if (state.openId === null) return;
        if (threads.get(state.openId)?.loaded) catchUp(state.openId);
        markRead(state.openId);   // the line may have dropped as it was said
      });
    },
    event: (conversation, event) => {
      if (event.kind === 'created') typing.stop(conversation, event.message.sender.id);   // what they were writing has arrived
      apply(conversation, event);
    },
    typing: (conversation, userId, name) => typing.show(conversation, userId, name),
    friends: () => { void notices.refresh(true); void loadBlocked(); },
    notices: () => void accountNotices.refresh(),
    owner: () => void ownerNews?.refresh(),
    away: () => !deps.visible(),
    conversations() {
      void refreshList();
      peopleMayHaveChanged();
      if (state.openId !== null) void receipts.fetch(state.openId);   // a switch may have been flipped by someone
    },
    hidden: (conversation, messageId) => drop(conversation, messageId),
    // Deleted for you on another device: what this page holds goes, and an open thread asks again (it is empty now, for you).
    cleared: (conversation) => afterTrim(conversation),
    pins: (conversation) => { if (threads.get(conversation)?.loaded) void refreshPins(conversation); },
    read: (conversation, userId, seq) => receipts.read(conversation, userId, seq),
    delivered: (conversation, userId, seq) => receipts.delivered(conversation, userId, seq),
    events(conversation, events, hasMore) {
      askedFrom.delete(conversation);
      for (const e of events) apply(conversation, e, true);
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
      deps.clearNotifications?.(conversation, true);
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
    replaced() { state.notice = say.chat.replaced; },
    // Not reconnecting on purpose: the page must reload, and the update bar says so; "reconnecting" would not be true.
    tooOld() { state.offline = false; },
  };

  // Back from the information page (its own step in the history) only closes it.
  deps.nav.onPop(() => {
    const done = () => { state.infoPage = false; const id = idFromPath(); if (id === null) toList(); else show(id); };
    // Stepping back from the information page slides it out, as it slid in.
    if (state.infoPage && idFromPath() === state.openId) leaveSheet(root.querySelector('.info-sheet'), done); else done();
  });
  document.addEventListener('visibilitychange', () => {
    told = undefined; tellViewing();
    if (!deps.visible()) return;
    offlineBar.again();
    update();
    live?.retryNow();
    outbox.retryAll();
    if (state.openId !== null) { markRead(state.openId); deps.clearNotifications?.(state.openId); }
  });
  // The window comes to the front without having been hidden (another window was over it).
  addEventListener('focus', () => {
    // A desktop window shown again from the tray was never hidden to the browser: the focus is what tells.
    live?.retryNow();
    if (state.openId !== null && deps.visible()) { markRead(state.openId); deps.clearNotifications?.(state.openId); }
  });

  addEventListener('online', () => { update(); live?.retryNow(); outbox.retryAll(); });
  addEventListener('offline', () => update());

  
  update();
  const begin = () => api.me(true).then(async (result) => {
    if (!result.ok) { handleFailure(result); return; }
    // Someone who asked to join and is not yet a member sees only the waiting screen: no list, no socket.
    if ((result.data.standing ?? 'member') !== 'member') {
      mountWaiting(root, api, go, result.data, (check) => document.addEventListener('visibilitychange', () => { if (deps.visible()) check(); }));
      return;
    }
    state.me = result.data;
    rememberAppCalls(state.me.appCalls === true);
    outbox.use(state.me.gomId);
    void loadBlocked();
    drafts = deps.drafts?.(state.me.gomId) ?? null;
    for (const [id, t] of threads) if (t.draft === '' && t.editing === null) t.draft = drafts?.load(id) ?? '';
    // A reload loses files picked but not sent, and a change being made to a sent message; typed words are kept (drafts).
    deps.holdReload?.(() => deps.calls?.busy() === true || deps.rooms?.busy() === true || [...threads.values()].some((t) => t.tray.length > 0 || t.editing !== null) || voice.current() !== null);
    live = deps.live(handlers);
    live.start();
    void notices.refresh(false);   // the number on the contacts icon; what is already waiting is not announced
    void accountNotices.refresh();
    if (deps.desktop !== undefined && state.me.isOwner) ownerNews = createOwnerNews(api, deps.desktop, () => deps.visible());
    void ownerNews?.refresh();
    await refreshList();
    if (state.openId !== null) show(state.openId);
    deps.shares?.ready();
    void pushOffer.offer();
  });

  let starting: Promise<void> | null = null;
  /** Once at a time: a pull while the page is still starting must not start a second socket. */
  const start = (): Promise<void> => starting ??= begin().finally(() => { starting = null; });
  deps.pullFetch?.(async () => {
    // Not loaded yet (no connection at first): there is no list to fetch again, so the page starts over, still without a reload.
    if (state.me === null) { await start(); return; }
    live?.retryNow();
    void notices.refresh(false);
    void accountNotices.refresh();
    await refreshList();
  });
  void start();
}
