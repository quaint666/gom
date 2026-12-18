import type { Api, Failure } from '../api.js';
import type { Held } from '../view/held.js';
import type { ChatDeps } from '../pages/chat.js';

/** What every part of the conversation page is given: where it draws, the server, the surroundings, and the page's own two acts. */
export interface Page {
  root: HTMLElement;
  api: Api;
  deps: ChatDeps;
  /** State the page draws from: writing to it has the page drawn again. */
  held: Held;
  /** Draws the page now, for code that goes on to look at what is drawn (focus, scrolling, a dialog). */
  flush(): void;
  /** Has the page drawn again for a change it does not hold itself (the clock, the connection, a sound's own time). */
  update(): void;
  /** Shows a failure from the server (or goes to sign-in when the session is gone). */
  fail(failure: Failure): void;
}
