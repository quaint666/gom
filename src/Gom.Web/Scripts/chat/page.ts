import type { Api, Failure } from '../api.js';
import type { ChatDeps } from '../pages/chat.js';

/** What every part of the conversation page is given: where it draws, the server, the surroundings, and the page's own two acts. */
export interface Page {
  root: HTMLElement;
  api: Api;
  deps: ChatDeps;
  /** Draws the whole page again. */
  update(): void;
  /** Shows a failure from the server (or goes to sign-in when the session is gone). */
  fail(failure: Failure): void;
}
