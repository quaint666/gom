/**
 * "No connection", said once (UX-39). The chat page knows, from its socket and the browser; it says so here, so that the other places
 * of the same window show the same bar and no error box repeats it.
 */
import { signal } from '@preact/signals';
import { say } from '../say.js';
import * as icons from './icons.js';

/** While the bar is up, what tries to connect again at once; null while there is a connection. */
export const noConnection$ = signal<(() => void) | null>(null);

export const OfflineNote = () => {
  const retry = noConnection$.value;
  return retry === null ? null
    : <div class="warn" role="status">{icons.wifiOff()}<span>{say.chat.offline}</span><button class="btn secondary small" type="button" data-retry="" onClick={retry}>{say.common.retry}</button></div>;
};
