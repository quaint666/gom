/**
 * The app's side of the page's `gomDesktop` conversation (`Scripts/desktop.ts` in the server's project is the page's side, and
 * describes the messages). Everything the page says is treated as untrusted: a message is read only if every part it needs is
 * there and of the right kind, and what it carries is bounded.
 */
/** 2 added shared sound (`soundoff` from the page, `sound` from the app); the app offers sound only to a page that said it speaks 2. */
export const DESKTOP_PROTOCOL = 2;

export type NoteLevel = 'words' | 'name' | 'nothing';
export const LEVELS: readonly NoteLevel[] = ['words', 'name', 'nothing'];

/** The choices a computer keeps, and the page shows in Settings. */
export interface Settings { notifications: boolean; level: NoteLevel; closeToTray: boolean; startAtLogin: boolean }

/** How the call stands, as the page tells it: ringing for you (`incoming`), on from your calling until it ends (`active`), or not (`none`). */
export interface CallState { s: 'incoming' | 'active' | 'none'; name: string; video: boolean; muted: boolean }
export const CALL_STATES: readonly CallState['s'][] = ['incoming', 'active', 'none'];
/** What the app can ask the page to do for the call: its own buttons (`answer`, `decline` from the alert, `mute`, `hangup` from the tray). */
export type CallAction = 'answer' | 'decline' | 'mute' | 'hangup';

export type FromPage =
  | { t: 'hello'; v: number }
  | { t: 'notify'; c: string; title: string; body: string; quiet?: boolean }
  | { t: 'unread'; n: number }
  | { t: 'clear'; c: string }
  | { t: 'soundoff' }
  | ({ t: 'call' } & CallState)
  | { t: 'set'; patch: Partial<Settings> };

/** A conversation's id is a UUID; anything much longer is not one. */
export const MAX_ID = 64;
/** Far above what the page sends (it cuts a message's words to the list's preview), so only a page gone wrong is cut. */
export const MAX_TEXT = 2000;
export const MAX_BADGE = 99_999;
/** A name is a person's display name; far more than that is a page gone wrong. */
export const MAX_NAME = 100;

const isId = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= MAX_ID;

/** What the page said, or null when it is not a message this app takes. */
export function parseFromPage(data: unknown): FromPage | null {
  let m: Record<string, unknown>;
  try {
    const parsed = JSON.parse(typeof data === 'string' ? data : '') as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    m = parsed as Record<string, unknown>;
  } catch { return null; }

  switch (m['t']) {
    case 'hello': return typeof m['v'] === 'number' && Number.isInteger(m['v']) ? { t: 'hello', v: m['v'] } : null;
    case 'notify':
      return isId(m['c']) && typeof m['title'] === 'string' && typeof m['body'] === 'string'
        ? { t: 'notify', c: m['c'], title: m['title'].slice(0, MAX_TEXT), body: m['body'].slice(0, MAX_TEXT), ...(m['quiet'] === true ? { quiet: true } : {}) } : null;
    case 'unread':
      return typeof m['n'] === 'number' && Number.isInteger(m['n']) && m['n'] >= 0 ? { t: 'unread', n: Math.min(m['n'], MAX_BADGE) } : null;
    case 'clear': return isId(m['c']) ? { t: 'clear', c: m['c'] } : null;
    case 'soundoff': return { t: 'soundoff' };
    case 'call': {
      const s = CALL_STATES.find((c) => c === m['s']);
      return s !== undefined && typeof m['name'] === 'string' && typeof m['video'] === 'boolean' && typeof m['muted'] === 'boolean'
        ? { t: 'call', s, name: m['name'].slice(0, MAX_NAME), video: m['video'], muted: m['muted'] } : null;
    }
    case 'set': {
      const patch: Partial<Settings> = {};
      if (typeof m['notifications'] === 'boolean') patch.notifications = m['notifications'];
      if (typeof m['closeToTray'] === 'boolean') patch.closeToTray = m['closeToTray'];
      if (typeof m['startAtLogin'] === 'boolean') patch.startAtLogin = m['startAtLogin'];
      if (LEVELS.includes(m['level'] as NoteLevel)) patch.level = m['level'] as NoteLevel;
      return Object.keys(patch).length === 0 ? null : { t: 'set', patch };
    }
    default: return null;
  }
}

/** The answer to the page's hello: this app's version and the choices it keeps. */
export const helloMessage = (version: string, s: Settings): string => JSON.stringify({ t: 'hello', v: DESKTOP_PROTOCOL, app: version, ...s });

/** The choices as they are now (after a `set`, or when the tray menu changed one). */
export const settingsMessage = (s: Settings): string => JSON.stringify({ t: 'settings', ...s });

/** A notification was clicked: the page shows that conversation. */
export const openMessage = (conversation: string): string => JSON.stringify({ t: 'open', c: conversation });

/**
 * A shared screen has sound from one app: the page opens the microphone with this label (a device the app made) and adds its track to
 * the share. Sent before the share is answered, so the page has it when its share starts.
 */
export const soundMessage = (label: string): string => JSON.stringify({ t: 'sound', label });

/** The person chose something for the call in the app (the alert's buttons, the tray's items): the page does what its own buttons do. */
export const callMessage = (action: CallAction): string => JSON.stringify({ t: 'call', do: action });
