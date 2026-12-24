import { notificationText } from './notifytext.js';
import { helloMessage, parseFromPage, settingsMessage, type CallState, type Settings } from './protocol.js';

/** What the page's messages are answered with: the app's choices, its notifications and badge, and a way to speak to the page. */
export interface Bridge {
  version: string;
  settings(): Settings;
  /** Changes some choices, keeps them, and gives the choices as they are now. */
  change(patch: Partial<Settings>): Settings;
  show(conversation: string, note: { title: string; body: string; quiet?: boolean }): void;
  clear(conversation: string): void;
  unread(count: number): void;
  /** The page said hello and speaks protocol `version`. */
  hello(version: number): void;
  /** The page's share has ended: the sound made for it is taken away. */
  soundOff(): void;
  /** How the call stands now (told each time it changes). */
  call(state: CallState): void;
  send(message: string): void;
}

/** One message from the page (already known to come from the server's own page), read, checked, and acted on. */
export function handleFromPage(bridge: Bridge, data: unknown): void {
  const m = parseFromPage(data);
  if (m === null) return;
  switch (m.t) {
    case 'hello': bridge.hello(m.v); bridge.send(helloMessage(bridge.version, bridge.settings())); return;
    case 'notify': if (bridge.settings().notifications) bridge.show(m.c, { ...notificationText(m.title, m.body), ...(m.quiet ? { quiet: true } : {}) }); return;
    case 'unread': bridge.unread(m.n); return;
    case 'clear': bridge.clear(m.c); return;
    case 'soundoff': bridge.soundOff(); return;
    case 'call': bridge.call({ s: m.s, name: m.name, video: m.video, muted: m.muted }); return;
    case 'set': bridge.send(settingsMessage(bridge.change(m.patch))); return;
  }
}
