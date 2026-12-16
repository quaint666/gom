import { Notification } from 'electron';
import { notificationText } from './notifytext.js';
import type { CallAction, CallState, Settings } from './protocol.js';
import type { Strings } from './strings.js';

/** What the alert needs of a notification: Electron's `Notification` has all of it (a test gives its own). */
export interface AlertNote {
  on(event: 'click' | 'close', listener: () => void): unknown;
  on(event: 'action', listener: (event: unknown, index: number) => void): unknown;
  show(): void;
  close(): void;
}
export interface AlertOptions {
  title: string; body: string; icon: string; urgency: 'critical'; timeoutType: 'never'; silent: boolean;
  actions: Array<{ type: 'button'; text: string }>;
}

export interface CallAlertDeps {
  icon: string;
  strings: Strings;
  settings(): Settings;
  /** Whether the window is in front and has the focus: the call screen is then in plain sight and needs no alert. */
  focused(): boolean;
  /** Asks the page to do what its own button does. */
  act(action: CallAction): void;
  /** Brings the window forward, as far as the desktop lets an app do that (Wayland may only flash its icon). */
  raise(): void;
  /** Shows nothing where notifications are not supported. */
  supported?(): boolean;
  make?(options: AlertOptions): AlertNote;
}

/** The buttons, in this order: the index an `action` event carries. */
const ANSWER = 0;
const DECLINE = 1;

/**
 * The alert for a call that rings while the window is not in front: a notification that stays until the call is answered, declined or
 * over (`urgency: critical`, never timing out), with Answer and Decline where the desktop shows buttons (a notification area must
 * advertise `actions`; one that does not still shows the alert, and a click on it raises the window). It follows the notifications
 * choice and the level: at the quietest level it says "Incoming call" without a name. The page rings by itself, so the alert is silent.
 */
export function createCallAlert(deps: CallAlertDeps) {
  let note: AlertNote | null = null;
  const supported = deps.supported ?? ((): boolean => Notification.isSupported());
  const make = deps.make ?? ((options: AlertOptions): AlertNote => new Notification(options) as unknown as AlertNote);

  const close = (): void => {
    const was = note;
    note = null;
    was?.close();
  };

  function show(state: CallState): void {
    if (note !== null) return;   // the same call: not shown again
    const settings = deps.settings();
    if (!settings.notifications || deps.focused() || !supported()) return;
    const quiet = settings.level === 'nothing';
    const text = notificationText(quiet ? 'Gom' : state.name, state.video ? deps.strings.callIncomingVideo : deps.strings.callIncoming);
    const made = make({
      title: text.title, body: text.body, icon: deps.icon, urgency: 'critical', timeoutType: 'never', silent: true,
      actions: [{ type: 'button', text: deps.strings.callAnswer }, { type: 'button', text: deps.strings.callDecline }],
    });
    note = made;
    // A note that was let go of (replaced, or closed by the desktop) does nothing more: only the one on screen acts.
    const mine = (): boolean => note === made;
    made.on('click', () => { if (!mine()) return; close(); deps.raise(); });
    made.on('action', (_event, index) => {
      if (!mine()) return;
      close();
      if (index === ANSWER) { deps.act('answer'); deps.raise(); } else if (index === DECLINE) deps.act('decline');
    });
    made.on('close', () => { if (mine()) note = null; });
    made.show();
  }

  return {
    /** The call's summary changed: an alert while it rings, none otherwise. */
    update(state: CallState): void {
      if (state.s === 'incoming') show(state); else close();
    },
    /** Nothing rings any more (the page went away, the app is closing). */
    clear: close,
    shown: (): boolean => note !== null,
  };
}
