import { addToShare, sharedSoundTrack, type Devices } from './desktopsound.js';
import type { CallState } from './calls/call.js';
import type { DeviceSubscription, Pusher } from './push.js';

/**
 * The page's side of the desktop app (`desktop/`: Gom's pages in a window of their own on Linux). The app puts a `gomDesktop` object on
 * Gom's own pages only; messages both ways are JSON strings with a protocol version from the start, as `app.ts`'s are. It is not
 * `gomApp` (Android's), and an app that says nothing leaves the page exactly as a browser has it, calls included.
 *
 * A desktop window has no push service, so nothing reaches it from outside: the page is what hears of a new message (it holds the
 * live connection), and it asks the app to show the notification. The page keeps running, hidden, while the window is closed to the
 * tray; once the app is quit there is nothing to notify. What a notification says (the whole message, the name, nothing) is
 * worked out here, from the person's choice, so the app only shows text it is given.
 *
 * Protocol 1:
 * - page → app: `{t: 'hello', v}`, `{t: 'notify', c, title, body, quiet?}` (a message to announce, for conversation `c`; `quiet`: without sound), `{t: 'unread', n}`
 *   (what the badge counts), `{t: 'clear', c}` (that conversation is on screen: close its notifications), and
 *   `{t: 'set', notifications?, level?, closeToTray?, startAtLogin?}` (the person changed a choice in Settings).
 * - app → page: `{t: 'hello', v, app, notifications, level, closeToTray, startAtLogin}`, `{t: 'settings', notifications, level, closeToTray, startAtLogin}` (the
 *   choices as the app keeps them: after a `set`, or when the tray menu changed one) and `{t: 'open', c}` (a notification was
 *   clicked: show that conversation).
 *
 * A call, added to protocol 2 (nothing changes for an app or a page that does not know it; both sides ignore a message they do not know):
 * page → app `{t: 'call', s, name, video, muted}` each time the call's summary changes (`s` is `incoming` while it rings for you, `active`
 * from your calling until it ends, `none` after; `Scripts/calls/call.tsx`), and app → page `{t: 'call', do}` with `do` one of `answer` and
 * `decline` (the alert's buttons), `mute` and `hangup` (the tray's items): the page does what its own buttons do.
 *
 * Protocol 2 adds sound with a shared screen: app → page `{t: 'sound', label}` (the label of a microphone the app made, which carries one
 * app's sound; sent before the share starts) and page → app `{t: 'soundoff'}` (that share has ended). An app offers sound only to a
 * page that said hello with 2 or more.
 */
export const DESKTOP_PROTOCOL = 2;

/**
 * The object the app puts on the page: it takes strings, and hands the app's messages to `onmessage`, or, where an app cannot give the
 * page a property to assign (Electron's isolated bridge), to the function given to `listen`.
 */
export interface DesktopPort {
  postMessage(message: string): void;
  onmessage?: ((event: { data: unknown }) => void) | null;
  listen?(callback: (message: string) => void): void;
}

/** What a notification shows: the words, the name only, or nothing but "a new message" (the same three as a phone's). */
export type NoteLevel = 'words' | 'name' | 'nothing';

/** The choices this computer keeps: the app holds them (a person's phone and computer are set apart), the page shows and changes them. */
export interface DesktopSettings {
  /** Show a notification for a new message while the app is open (open, or closed to the tray). */
  notifications: boolean;
  level: NoteLevel;
  /** Closing the window keeps Gom running in the tray (so notifications go on); off, closing it quits. */
  closeToTray: boolean;
  /**
   * Start Gom when the person signs in to the computer (to the tray, when closing goes there). Absent when the app does not offer it
   * (an older app), and then Settings does not show the choice.
   */
  startAtLogin?: boolean;
}

/** What is assumed until the app has said hello. */
export const DESKTOP_DEFAULTS: DesktopSettings = { notifications: true, level: 'words', closeToTray: true };

export interface Desktop {
  /** The app's own version ("3.4.0"), once it has said hello. */
  appVersion(): string | null;
  settings(): DesktopSettings;
  /** Changes some choices: they show at once, and the app keeps them (and says so, with `settings`). */
  change(patch: Partial<DesktopSettings>): void;
  /** Called when the app says what the choices are now. */
  onSettings(callback: () => void): void;
  /** Asks the app to show a notification; nothing is sent when the person has turned them off. */
  notify(note: { c: string; title: string; body: string; quiet?: boolean }): void;
  /** What the badge counts (a number that has not changed is not sent again). */
  unread(total: number): void;
  clear(conversation: string): void;
  /** Called with the conversation of a notification the person clicked. */
  onOpen(callback: (conversation: string) => void): void;
  /** Tells the app how the call stands (a summary not told twice), so it can alert and fill the tray. */
  call(state: CallState): void;
  /** Called with what the person chose in the app for the call that is on: the alert's buttons or the tray's items. */
  onCallAction(callback: (action: CallAction) => void): void;
  /**
   * Wraps the page's way of sharing the screen: when the app has made a microphone with one app's sound for this share, its track is
   * added to the share, and the app is told when the share ends.
   */
  display(show: (options: DisplayMediaStreamOptions) => Promise<MediaStream>, devices: Devices): (options: DisplayMediaStreamOptions) => Promise<MediaStream>;
  /** Notifications are the app's, not a push service's: the page's own notification code finds nothing to subscribe to. */
  pusher: Pusher;
}

/** The app's object, when this page runs inside it. */
export const desktopPort = (w: Window = window): DesktopPort | undefined => {
  const port = (w as Window & { gomDesktop?: unknown }).gomDesktop;
  return typeof port === 'object' && port !== null && typeof (port as DesktopPort).postMessage === 'function' ? port as DesktopPort : undefined;
};

const LEVELS: readonly NoteLevel[] = ['words', 'name', 'nothing'];

/** What the app can ask of the call that is on. */
export type CallAction = 'answer' | 'decline' | 'mute' | 'hangup';
const CALL_ACTIONS: readonly CallAction[] = ['answer', 'decline', 'mute', 'hangup'];
/** A name is cut to this before it goes to the app (the app cuts it again: it takes nothing on trust). */
const MAX_CALL_NAME = 100;

/** The choices in a message from the app, or null when it does not carry all three. */
const settingsOf = (m: Record<string, unknown>): DesktopSettings | null =>
  typeof m['notifications'] === 'boolean' && typeof m['closeToTray'] === 'boolean' && LEVELS.includes(m['level'] as NoteLevel)
    ? { notifications: m['notifications'], level: m['level'] as NoteLevel, closeToTray: m['closeToTray'], ...(typeof m['startAtLogin'] === 'boolean' ? { startAtLogin: m['startAtLogin'] } : {}) } : null;

const parse = (data: unknown): Record<string, unknown> | null => {
  try {
    const m = JSON.parse(typeof data === 'string' ? data : '') as unknown;
    return typeof m === 'object' && m !== null && typeof (m as { t?: unknown }).t === 'string' ? m as Record<string, unknown> : null;
  } catch { return null; }
};

export function createDesktop(port: DesktopPort): Desktop {
  let version: string | null = null;
  let current: DesktopSettings = { ...DESKTOP_DEFAULTS };
  let badge = -1;
  let soundLabel: string | null = null;
  const changed: Array<() => void> = [];
  const opened: Array<(conversation: string) => void> = [];
  const calling: Array<(action: CallAction) => void> = [];
  let callTold = '';
  const send = (m: object): void => { try { port.postMessage(JSON.stringify(m)); } catch { /* the app is going away */ } };

  const hear = (data: unknown): void => {
    const m = parse(data);
    if (m === null) return;
    if (m['t'] === 'hello') {
      if (typeof m['app'] === 'string') version = m['app'];
      const s = settingsOf(m);
      if (s !== null) { current = s; for (const f of changed) f(); }
    } else if (m['t'] === 'settings') {
      const s = settingsOf(m);
      if (s !== null) { current = s; for (const f of changed) f(); }
    } else if (m['t'] === 'sound') {
      if (typeof m['label'] === 'string' && m['label'] !== '') soundLabel = m['label'];
    } else if (m['t'] === 'open') {
      if (typeof m['c'] === 'string' && m['c'] !== '') for (const f of opened) f(m['c']);
    } else if (m['t'] === 'call') {
      const action = CALL_ACTIONS.find((a) => a === m['do']);
      if (action !== undefined) for (const f of calling) f(action);
    }
  };
  if (typeof port.listen === 'function') port.listen(hear);
  else port.onmessage = (event) => hear(event.data);
  send({ t: 'hello', v: DESKTOP_PROTOCOL });

  const pusher: Pusher = {
    support: () => 'unsupported',
    permission: () => (current.notifications ? 'granted' : 'denied'),
    subscribe: async (): Promise<DeviceSubscription | 'denied' | 'failed' | 'no-service'> => 'failed',
    current: async () => null,
    unsubscribe: async () => undefined,
    clear: (conversation) => send({ t: 'clear', c: conversation }),
  };

  return {
    appVersion: () => version,
    settings: () => ({ ...current }),
    change(patch) {
      current = { ...current, ...patch };
      send({ t: 'set', ...patch });
      for (const f of changed) f();
    },
    onSettings(callback) { changed.push(callback); },
    notify(note) { if (current.notifications) send({ t: 'notify', ...note }); },
    unread(total) {
      if (total === badge) return;
      badge = total;
      send({ t: 'unread', n: total });
    },
    clear: (conversation) => send({ t: 'clear', c: conversation }),
    onOpen(callback) { opened.push(callback); },
    call(state) {
      const message = { t: 'call', s: state.s, name: state.name.slice(0, MAX_CALL_NAME), video: state.video, muted: state.muted };
      const key = JSON.stringify(message);
      if (key === callTold) return;
      callTold = key;
      send(message);
    },
    onCallAction(callback) { calling.push(callback); },
    display: (show, devices) => async (options) => {
      soundLabel = null;
      const share = await show(options);
      const label = soundLabel;
      soundLabel = null;
      if (label === null) return share;
      const track = await sharedSoundTrack(label, devices);
      if (track === null) send({ t: 'soundoff' });
      else addToShare(share, track, () => send({ t: 'soundoff' }));
      return share;
    },
    pusher,
  };
}
