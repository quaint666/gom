import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import { signal, type Signal } from '@preact/signals';
import type { Api, Blocked, Conversation, Failure, FriendLists, FriendRequest, Person, PersonCard, User } from '../api.js';
import { say } from '../say.js';

/** How long the notice that someone is now a friend stays: long enough to tap "Nhắn tin". */
const NOW_FRIENDS_MS = 6000;

const NONE: FriendLists = { friends: [], incoming: [], outgoing: [] };

/** What the right-hand pane shows: a friend's page, the add-a-friend form, the requests, or nothing yet. A phone shows it as its own page. */
export type Detail = { kind: 'person'; gomId: string } | { kind: 'add' } | { kind: 'requests' } | null;
export type At = { x: number; y: number };
/** The request whose card is open (a tap on its row), the card the server gave (cover, picture, "Giới thiệu"), and whether "Chặn" is asking first. */
export interface OpenRequest { from: FriendRequest; card: PersonCard | null; error: Failure | null; asking: boolean }

/** What the parts of Contacts share. Each is a signal: a part reads what it draws, and an act changes it. */
export interface FriendsStore {
  user: Signal<User | null>;
  lists: Signal<FriendLists>;
  blocked: Signal<Blocked[]>;
  groups: Signal<Conversation[]>;
  /** When you last talked with each friend (their one-to-one conversation's last message), by Gom ID. */
  lastTalk: Signal<Map<string, string>>;
  tab: Signal<'friends' | 'groups'>;
  query: Signal<string>;
  detail: Signal<Detail>;
  /** Friends' cards (picture, wallpaper, about), fetched when a friend is opened. */
  cards: Signal<Map<string, PersonCard>>;
  /** The "+" menu (add a friend, make a group), and where it was opened. */
  plusMenu: Signal<{ at: At } | null>;
  /** The friend whose "..." menu (unfriend, block) is open, and where it was opened. */
  menu: Signal<{ gomId: string; at: At } | null>;
  /** The group whose menu is open (nothing to do with a friend's), and the group being asked about leaving. */
  groupMenu: Signal<{ id: string; at: At } | null>;
  leaving: Signal<Conversation | null>;
  friendId: Signal<string>;
  status: Signal<string>;
  copied: Signal<string>;
  error: Signal<Failure | null>;
  request: Signal<OpenRequest | null>;
  /** Someone whose request was just accepted here: a notice with a way to write to them. */
  nowFriends: Signal<Person | null>;
  /** Unfriending and blocking ask first: one tap on the wrong row is easy. */
  sure: Signal<{ kind: 'unfriend' | 'block'; person: Person } | null>;
}

export function createStore(): FriendsStore {
  return {
    user: signal(null), lists: signal(NONE), blocked: signal([]), groups: signal([]), lastTalk: signal(new Map()), tab: signal('friends'), query: signal(''),
    detail: signal(null), cards: signal(new Map()), plusMenu: signal(null), menu: signal(null), groupMenu: signal(null), leaving: signal(null),
    friendId: signal(''), status: signal(''), copied: signal(''), error: signal(null), request: signal(null), nowFriends: signal(null), sure: signal(null),
  };
}

type Done = { ok: true } | Failure;

/** What the page does with the server, and the steps between its places. */
export function createActions(api: Api, go: (path: string) => void, origin: string, s: FriendsStore) {
  /** A phone shows the list or one page at a time; there a page opened from the list is an entry of its own in the history, so the phone's back button returns to the list (not to the tab before). */
  const oneAtATime = (): boolean => typeof matchMedia === 'function' && matchMedia('(max-width: 899.98px)').matches;
  const MARK = 'gomContacts';

  function open(next: NonNullable<Detail>): void {
    if (s.detail.value === null && oneAtATime()) history.pushState({ [MARK]: true }, '', location.pathname + location.search);
    s.detail.value = next;
  }

  /** The bar's back arrow: the same step as the back button. */
  function closeDetail(): void {
    if (history.state?.[MARK] === true) { history.back(); return; }   // the pop closes it
    s.detail.value = null;
  }

  /** The back button on a phone: the list shows again. */
  function popped(): void {
    if (s.detail.value !== null && location.pathname === '/friends' && history.state?.[MARK] !== true && oneAtATime()) s.detail.value = null;
  }

  async function reload(): Promise<void> {
    const [f, b, g] = await Promise.all([api.friends(), api.blocks(), api.conversations()]);
    if (f.ok) s.lists.value = f.data; else s.error.value = f;
    const shown = s.detail.value;
    if (shown?.kind === 'person' && !s.lists.value.friends.some((p) => p.gomId === shown.gomId)) s.detail.value = null;
    if (b.ok) s.blocked.value = b.data; else s.error.value = b;
    if (g.ok) {
      s.groups.value = g.data.filter((c) => c.kind === 'group');
      s.lastTalk.value = new Map(g.data.flatMap((c) => c.kind === 'direct' && c.peer?.gomId && c.lastMessage ? [[c.peer.gomId, c.lastMessage.createdAt] as const] : []));
    } else s.error.value = g;
  }

  /** The people and groups an act is under way for: a second tap sends nothing (UX-2). */
  const underWay = new Set<string>();
  async function once(who: string, run: () => Promise<void>): Promise<void> {
    if (underWay.has(who)) return;
    underWay.add(who);
    try { await run(); } finally { underWay.delete(who); }
  }

  const act = (who: string, run: () => Promise<Done>) => once(who, async () => {
    const result = await run();
    if (!result.ok) { s.error.value = result; return; }
    s.error.value = null; s.status.value = '';
    await reload();
  });

  async function message(gomId: string, then = ''): Promise<void> {
    const result = await api.openDirect(gomId);
    if (!result.ok) { s.error.value = result; return; }
    go(`/c/${result.data.id}${then}`);
  }

  /** A friend is opened on the right; their card (wallpaper, about) is fetched once. */
  async function openPerson(p: Person): Promise<void> {
    open({ kind: 'person', gomId: p.gomId });
    if (s.cards.value.has(p.gomId) || p.id === undefined) return;
    const result = await api.person(p.id);
    if (!result.ok) return;
    s.cards.value = new Map(s.cards.value).set(p.gomId, result.data);
  }

  async function openRequest(from: FriendRequest): Promise<void> {
    s.request.value = { from, card: null, error: null, asking: false };
    const result = await api.person(from.id);
    const now = s.request.value;
    if (now === null || now.from.id !== from.id) return;
    s.request.value = result.ok ? { ...now, card: result.data } : { ...now, error: result };
  }

  /**
   * Answers a request (accept, decline or block), then closes its card and loads the lists again. A refusal is said on the open card;
   * from a row there is none, so it is said on the page and the lists are loaded again (the request may be gone).
   */
  const answer = (who: string, run: () => Promise<Done>, accepted: Person | null = null) => once(who, async () => {
    const result = await run();
    if (!result.ok) {
      if (s.request.value !== null) s.request.value = { ...s.request.value, error: result };
      else { s.error.value = result; await reload(); }
      return;
    }
    s.request.value = null;
    s.error.value = null;
    s.nowFriends.value = accepted;
    if (accepted !== null) window.setTimeout(() => { if (s.nowFriends.value === accepted) s.nowFriends.value = null; }, NOW_FRIENDS_MS);
    await reload();
  });

  /** Sends a request to the person typed; false when nothing was sent. */
  async function ask(raw: string): Promise<void> {
    const id = raw.trim().replace(/^@/, '');   // the ID is shown with one, so it gets typed with one
    s.error.value = null; s.status.value = '';
    const result = await api.askFriend(id);
    if (!result.ok) { s.error.value = result; return; }
    s.status.value = result.data.status === 'friends' ? say.friends.alreadyFriends(id.toLowerCase()) : say.friends.requestSentTo(id.toLowerCase());
    s.friendId.value = '';
    await reload();
  }

  async function copyLink(): Promise<void> {
    const user = s.user.value;
    if (user === null) return;
    try { await navigator.clipboard.writeText(origin + '/add/' + user.gomId); s.copied.value = say.friends.copied; } catch { s.copied.value = say.friends.copyFailed; }
  }

  async function start(): Promise<void> {
    const result = await api.me();
    if (!result.ok) {
      if (result.error === 'unauthorized') go('/sign-in'); else s.error.value = result;
      return;
    }
    s.user.value = result.data;
    await reload();
  }

  return { open, closeDetail, popped, reload, act, message, openPerson, openRequest, answer, ask, copyLink, start };
}

export type FriendsActions = ReturnType<typeof createActions>;

export interface FriendsContext { api: Api; go: (path: string) => void; origin: string; store: FriendsStore; do: FriendsActions }
export const FriendsCtx = createContext<FriendsContext | null>(null);
export function useFriends(): FriendsContext {
  const ctx = useContext(FriendsCtx);
  if (ctx === null) throw new Error('A part of Contacts was drawn outside the page.');
  return ctx;
}
