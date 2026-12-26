/** What the chat page is handed of encrypted chats’ keys where encryption is on (e2e.js; e2e/groups.ts): a group’s, and what a stuck one-to-one chat offers. */
import type { ChatMessage } from '../api.js';

export interface SealedChats {
  /** A conversation is shown: a group's keys are brought up to date where it has any, which never makes them. */
  open(conversation: string): Promise<void>;
  /** Told when something it shows has changed. */
  listen(changed: () => void): void;
  /** A group that has keys: what is sent there is sealed. */
  isSealed(conversation: string): boolean;
  /** A group this device cannot seal for now: what was typed stays. */
  blocked(conversation: string): boolean;
  /** The lines to draw before a message (by its id) and, under '', after the newest. `whole`: nothing older is left to load. */
  lines(conversation: string, messages: readonly ChatMessage[], whole: boolean): ReadonlyMap<string, readonly string[]>;
  /** Draws into an element of the page's, which holds nothing else: what stands above the message field, or who the keys are for. */
  draw(into: HTMLElement, conversation: string, part: 'bar' | 'members'): void;
}
