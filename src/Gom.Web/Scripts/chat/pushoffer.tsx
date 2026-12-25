import type { PushLevel } from '../api.js';
import * as icons from '../view/icons.js';
import { NO_PUSH_SERVICE } from '../push.js';
import { say } from '../say.js';
import type { Page } from './page.js';

/** Remembered per device (browser storage) once "Để sau" is tapped: the banner does not come back there. */
const PUSH_LATER = 'gom-push-later';

/** Notifications were turned on here after all: a subscription lost later is asked about again (NOT-1). */
export function forgetLater(): void {
  try { localStorage.removeItem(PUSH_LATER); } catch { /* no storage: nothing was kept */ }
}

/** The one-time banner that offers notifications on this device. */
export function createPushOffer(page: Page) {
  const { api, deps } = page;
  /** The banner that offers notifications: the server's key and the level to register with, while it is offered. */
  const pushOffer$ = page.held<{ key: string; level: PushLevel; busy: boolean; failed: boolean; noService?: boolean } | null>(null);
  /** Once per device: turn notifications on from here (the browser asks in the tap itself), or not now. */
  const pushBanner = () => pushOffer$.value === null ? null : pushOffer$.value === null ? null : (
    <div class="pushbar" data-push-banner="">
      {icons.bell()}
      <span>{pushOffer$.value.noService ? NO_PUSH_SERVICE : pushOffer$.value.failed ? say.chat.pushFailed : say.chat.pushOffer}</span>
      {pushOffer$.value.failed ? null : <button class="btn small" type="button" data-push-yes="" disabled={pushOffer$.value.busy} onClick={() => void acceptPush()}>{say.chat.turnOn}</button>}
      <button class="btn secondary small" type="button" data-push-later="" disabled={pushOffer$.value.busy} onClick={laterPush}>{pushOffer$.value.failed ? say.common.close : say.chat.later}</button>
    </div>
  );

  /** Offered only where it can work: push on at the server, this device not registered, the browser able and not blocking Gom. */
  async function offerPush(): Promise<void> {
    const p = deps.pusher;
    if (p === undefined || p.support() !== 'ok' || p.permission() === 'denied') return;
    try { if (localStorage.getItem(PUSH_LATER) === '1') return; } catch { /* no storage: offer it */ }
    const state = await api.pushState();
    if (!state.ok || state.data.subscribed) return;
    pushOffer$.value = { key: state.data.key, level: state.data.level, busy: false, failed: false };
  }

  async function acceptPush(): Promise<void> {
    const p = deps.pusher;
    if (pushOffer$.value === null || p === undefined || pushOffer$.value.busy) return;
    pushOffer$.value.busy = true;
    const sub = await p.subscribe(pushOffer$.value.key);
    const result = sub === 'denied' || sub === 'failed' || sub === 'no-service' ? null : await api.setPush(sub, pushOffer$.value.level);
    if (sub === 'denied' || result?.ok) pushOffer$.value = null;   // refused: the browser will not ask again, and Settings explains
    else if (sub === 'no-service') {
      // It never can on this browser: said once, and not offered again here.
      pushOffer$.value = { ...pushOffer$.value, busy: false, failed: true, noService: true };
      try { localStorage.setItem(PUSH_LATER, '1'); } catch { /* it is just not remembered */ }
    } else pushOffer$.value = { ...pushOffer$.value, busy: false, failed: true };
  }

  function laterPush(): void {
    pushOffer$.value = null;
    try { localStorage.setItem(PUSH_LATER, '1'); } catch { /* it is just not remembered */ }
  }

  return { offer: offerPush, view: pushBanner };
}
