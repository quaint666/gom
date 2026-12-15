import type { ChatMessage } from '../api.js';

/** How many of the newest messages a thread keeps once its reader is at the bottom of it. */
export const KEEP_NEWEST = 300;

/** A thread is trimmed only when it holds this many more than it keeps, so a busy one is cut in steps, not at every message. */
export const TRIM_SLACK = 100;

/**
 * The newest {@link KEEP_NEWEST} messages when the thread has grown {@link TRIM_SLACK} past that, and null when it has not.
 *
 * Every message the page holds is drawn, and a drawn message costs about 80 elements (measured: 2,050 messages were 166,000
 * elements and about 180 MB of memory in the page). A page left open for weeks, or read far back and then returned to the
 * bottom, would keep every row for good. The older messages are still on the server: "Tải tin cũ hơn" loads them back.
 */
export function trimmedToNewest(messages: readonly ChatMessage[]): ChatMessage[] | null {
  return messages.length > KEEP_NEWEST + TRIM_SLACK ? messages.slice(-KEEP_NEWEST) : null;
}
