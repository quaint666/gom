import type { CallLine, ChatMessage, Failure, MediaItem } from '../api.js';
import { say } from '../say.js';

/** A message as the thread shows it: stored, or still on its way (no sequence number yet). `noMentions`: words passed on, sent so that they mention nobody. */
export type Shown = ChatMessage & { state?: 'sending' | 'queued' | 'failed'; error?: Failure; noMentions?: boolean;
  /** Set by e2e.js on an opened message whose sender only the server vouches for (E2E-63). */
  unchecked?: boolean } & Noted;

/** Set by e2e.js on what it opened: the words a notification may show, '' where the line already says what kind, null for none (E2E-62). */
export interface Noted { noteWords?: string | null }

export type ThreadItem =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'new'; key: string; count: number }
  | { kind: 'notice'; key: string; msg: Shown }
  | { kind: 'msg'; key: string; msg: Shown; mine: boolean; first: boolean; last: boolean };

const RUN_GAP_MS = 5 * 60 * 1000;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** One or two letters for an avatar: the first letter of the first and the last word. */
export function initials(name: string): string {
  const all = name.trim().split(/\s+/).filter((w) => w !== '');
  // A bracket or a dash is not an initial: "Claude (test)" is CT. A name of marks alone keeps them.
  const bare = all.map((w) => w.replace(/^\p{P}+/u, '')).filter((w) => w !== '');
  const words = bare.length === 0 ? all : bare;
  if (words.length === 0) return '?';
  const first = (w: string): string => [...graphemes.segment(w)][0]?.segment.toLocaleUpperCase('vi') ?? '';
  return words.length === 1 ? first(words[0]!) : first(words[0]!) + first(words[words.length - 1]!);
}

/** How many colours an avatar can have (the classes a1 to a6 in the stylesheet). */
export const AVATAR_TONES = 6;

/** The same name always gets the same colour, so a person is easy to spot; it changes only when they rename themselves. */
export function avatarTone(name: string): number {
  let sum = 0;
  for (const ch of name.trim().toLocaleLowerCase('vi')) sum = (sum * 31 + ch.codePointAt(0)!) % 100_003;
  return (sum % AVATAR_TONES) + 1;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const dayKey = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const yesterdayOf = (now: Date): Date => new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12);

export function clock(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The label on a day pill. */
export function dayLabel(iso: string, now: Date): string {
  const d = new Date(iso);
  if (sameDay(d, now)) return say.notices.today;
  if (sameDay(d, yesterdayOf(now))) return say.notices.yesterday;
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** The short time in a list row: a clock today, then "Hôm qua", then the date. */
export function listTime(iso: string, now: Date): string {
  const d = new Date(iso);
  if (sameDay(d, now)) return clock(iso);
  if (sameDay(d, yesterdayOf(now))) return say.notices.yesterday;
  return d.getFullYear() === now.getFullYear() ? `${d.getDate()}/${d.getMonth() + 1}` : `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}

/** Both lists in sequence order, no repeats; a later copy of the same message wins. Neither input is changed. */
export function mergeMessages(have: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  const bySeq = new Map<number, ChatMessage>();
  for (const m of have) bySeq.set(m.seq, m);
  for (const m of incoming) bySeq.set(m.seq, m);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/**
 * `have` with a change to a message heard of (a recall, an edit, a reaction). One that is not there is added only if it is a recall
 * newer than the oldest held: a lone old message would break the paging. `whole` says nothing older is missing.
 */
export function mergeChange(have: readonly ChatMessage[], message: ChatMessage, recalled: boolean, whole: boolean): ChatMessage[] {
  const oldest = have[0]?.seq;
  const wanted = have.some((x) => x.id === message.id) || (recalled && (oldest === undefined ? whole : message.seq > oldest));
  return wanted ? mergeMessages(have, [message]) : [...have];
}

/** The side panel's list with these added: newest message first, each picture or file once (a later copy wins). Neither input is changed. */
export function mergeMedia(have: readonly MediaItem[], incoming: readonly MediaItem[]): MediaItem[] {
  const byId = new Map<string, MediaItem>();
  for (const i of have) byId.set(i.attachment.id, i);
  for (const i of incoming) byId.set(i.attachment.id, i);
  return [...byId.values()].sort((a, b) => b.seq - a.seq);   // a stable sort: inside one message the sender's order stays
}

/**
 * The items a thread draws, in order: day pills, the "new messages" divider, and messages marked as the first or last
 * of a run by one sender. Messages still being sent come last.
 * @param lastReadAtOpen what you had read when you opened it: the divider goes before the first message after this that is not yours
 */
export function buildThread(
  messages: readonly ChatMessage[], me: string, lastReadAtOpen: number | null, unreadCount: number, now: Date, pending: readonly Shown[] = [],
): ThreadItem[] {
  const items: ThreadItem[] = [];
  let dividerPlaced = false;
  let previous: { sender: string; at: number; day: string } | null = null;
  let lastDay: string | null = null;

  const add = (m: Shown, key: string): void => {
    const when = new Date(m.createdAt);
    const day = dayKey(when);
    const mine = m.sender.id === me;
    if (lastDay !== day) {
      items.push({ kind: 'day', key: `d:${day}`, label: dayLabel(m.createdAt, now) });
      lastDay = day;
      previous = null;
    }
    if (m.notice) {
      // A notice is a line between messages: it breaks a run, and is never "new" in the sense of the divider.
      items.push({ kind: 'notice', key, msg: m });
      previous = null;
      return;
    }
    if (!dividerPlaced && lastReadAtOpen !== null && unreadCount > 0 && m.seq > lastReadAtOpen && !mine) {
      items.push({ kind: 'new', key: 'new', count: unreadCount });
      dividerPlaced = true;
      previous = null;
    }
    const continues = previous !== null && previous.sender === m.sender.id && when.getTime() - previous.at <= RUN_GAP_MS;
    items.push({ kind: 'msg', key, msg: m, mine, first: !continues, last: true });
    previous = { sender: m.sender.id, at: when.getTime(), day };
  };

  // A message keeps one key from sending to sent (the writer and the clientId the server keeps), so its row, and a sound's play button in
  // it, is not drawn again in its place the moment it is confirmed: a tap on it just then went to a card that was thrown away.
  const keyOf = (m: Shown): string => `m:${m.sender.id}:${m.clientId}`;
  const confirmed = new Set(messages.map(keyOf));
  for (const m of messages) add(m, keyOf(m));
  for (const m of pending) if (!confirmed.has(keyOf(m))) add(m, keyOf(m));

  // A message is the last of its run unless the next item continues it.
  for (let i = 0; i < items.length - 1; i++) {
    const a = items[i]!; const b = items[i + 1]!;
    if (a.kind === 'msg' && b.kind === 'msg' && !b.first) a.last = false;
  }
  return items;
}

const dayFormat = new Intl.DateTimeFormat(say.locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
/** The last day a trim reached: its cutoff is the first moment it left alone, often the midnight after that day. */
const lastDayBefore = (before: string | null | undefined): string => before ? dayFormat.format(new Date(Date.parse(before) - 1)) : '';

/** How long a call lasted: 3:05, or 1:02:09 past an hour (the same in every language). */
export function callLength(seconds: number): string {
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds / 60) % 60, s = seconds % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** A call this person missed: it rang out, or found them busy (only the person called misses a call). */
export const missedByMe = (call: CallLine, me: string): boolean => call.callerId !== me && (call.outcome === 'missed' || call.outcome === 'busy');

/** A call's line in words, as whoever reads it sees it: the caller and the person called are told different things (design-notes rule 16). */
export function callTitle(call: CallLine, me: string): string {
  const mine = call.callerId === me;
  switch (call.outcome) {
    case 'completed': return call.video ? say.calls.videoCall : say.calls.voiceCall;
    case 'missed': return mine ? say.calls.noAnswer : call.video ? say.calls.missedVideo : say.calls.missed;
    case 'declined': return mine ? say.calls.declinedByThem : say.calls.youDeclined;
    case 'busy': return mine ? say.calls.busy : call.video ? say.calls.missedVideo : say.calls.missed;
    case 'failed': return say.calls.failed;
  }
}

/** The list's preview of a call: its words, and how long for one that was answered. */
export const callPreview = (call: CallLine, me: string): string =>
  call.outcome === 'completed' ? `${call.video ? say.calls.videoCall : say.calls.voiceCall} · ${callLength(call.seconds)}` : callTitle(call, me);

/** A notice in words, from the point of view of whoever reads it ("Bạn" and "bạn" for yourself). */
export function noticeText(m: ChatMessage, me: string): string {
  const notice = m.notice;
  if (!notice) return '';
  const who = m.sender.id === me ? say.common.you : m.sender.displayName;
  const target = notice.target ? (notice.target.id === me ? say.notices.you : notice.target.displayName) : '';
  switch (notice.type) {
    case 'added': return say.notices.added(who, target);
    case 'removed': return say.notices.removed(who, target);
    case 'left': return say.notices.left(who);
    case 'renamed': return say.notices.renamed(who, notice.title ?? '');
    case 'restyled': return say.notices.restyled(who);
    case 'pictured': return say.notices.pictured(who);
    case 'talk': return notice.seconds == null ? say.notices.talking(who, notice.title ?? '') : say.notices.talked(notice.title ?? '', Math.max(1, Math.floor(notice.seconds / 60)));
    case 'disappearing': return notice.seconds ? say.notices.disappearOn(who, say.chat.lasts(notice.seconds)) : say.notices.disappearOff(who);
    // The owner did it, but it is not about anyone: no name.
    case 'filesTrimmed': return say.notices.filesTrimmed(lastDayBefore(notice.before));
    case 'messagesTrimmed': return say.notices.messagesTrimmed(lastDayBefore(notice.before));
    case 'call': return notice.call ? callPreview(notice.call, me) : '';
  }
}

/** How long a video plays, as a player shows it: "0:42", "12:05", "1:02:03". Empty when unknown. */
export function playLength(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return '';
  const all = Math.round(ms / 1000);
  const h = Math.floor(all / 3600), m = Math.floor((all % 3600) / 60), sec = all % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`;
}

/** How much of a message a one-line preview shows: the pinned bar and panel, a search result or the pin list, what is being forwarded. */
export const CLIP = { pin: 100, result: 160, forward: 120 } as const;
