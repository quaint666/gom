import { useState } from 'preact/hooks';
import { forgetLater } from '../chat/pushoffer.js';
import type { PushLevel, PushState } from '../api.js';
import { chooseTakeCalls, takesCallsHere } from '../calls/here.js';
import { NO_PUSH_SERVICE } from '../push.js';
import { say } from '../say.js';
import { errorText } from '../text.js';
import { useBusy } from '../view/hooks.js';
import { Segmented } from '../view/ui.js';
import { useSettings } from './context.js';
import { DesktopCard } from './desktopcard.js';

/** Notifications for this device: a switch, how much they say, or why this device cannot have them. */
function PushCard({ p }: { p: PushState }) {
  const { api, store, pusher, signIn } = useSettings();
  const { busy, start, stop } = useBusy();
  const [status, setStatus] = useState('');
  const support = pusher?.support() ?? 'unsupported';

  /** On: ask the browser (this runs in the tap, as iPhones require), then tell the server. Off: both forget this device. */
  async function setOn(on: boolean): Promise<void> {
    if (pusher === undefined || !start()) return;
    setStatus('');
    if (on) {
      const sub = await pusher.subscribe(p.key);
      if (sub === 'denied') setStatus(say.settings.pushDenied);
      else if (sub === 'failed') setStatus(say.settings.pushFailed);
      else if (sub === 'no-service') setStatus(NO_PUSH_SERVICE);
      else {
        const result = await api.setPush(sub, p.level);
        if (result.ok) { forgetLater(); store.push.value = { ...p, subscribed: true }; setStatus(say.settings.pushTurnedOn); }
        else if (result.error === 'unauthorized') { signIn(); return; }
        else setStatus(errorText(result));
      }
    } else {
      // The server first: a device it still sends to must keep its subscription when it cannot be told.
      const result = await api.removePush(await pusher.current());
      if (result.ok) {
        await pusher.unsubscribe(); store.push.value = { ...p, subscribed: false }; setStatus(say.settings.pushTurnedOff); }
      else if (result.error === 'unauthorized') { signIn(); return; }
      else setStatus(errorText(result));
    }
    stop();
  }

  async function setLevel(level: PushLevel): Promise<void> {
    if (pusher === undefined || !start()) return;
    setStatus('');
    const sub = await pusher.current();
    const result = sub === null ? null : await api.setPush(sub, level);
    if (result !== null && !result.ok && result.error === 'unauthorized') { signIn(); return; }   // the switch stays off while the page goes to sign-in
    stop();
    if (result?.ok) { store.push.value = { ...p, level }; setStatus(say.settings.saved); }
    else if (result === null) { store.push.value = { ...p, subscribed: false }; setStatus(say.settings.pushGone); }
    else setStatus(errorText(result));
  }

  return (
    <div class="card" data-push="">
      {support === 'needs-home-screen' ? <p class="hint" data-push-home="">{say.settings.pushHomeScreen}</p>
        : support === 'unsupported' ? <p class="hint" data-push-unsupported="">{say.settings.pushUnsupported}</p>
        : !p.subscribed && pusher!.permission() === 'denied' ? <p class="hint" data-push-blocked="">{say.settings.pushBlocked}</p>
        : (
          <>
            <div class="pick"><input type="checkbox" id="push-on" data-push-switch="" checked={p.subscribed} disabled={busy}
              onChange={(e) => void setOn(e.currentTarget.checked)} />
              <label for="push-on">{say.settings.pushOn}</label></div>
            {p.subscribed ? (
              <div class="push-level" data-push-level="">
                <span class="field-title">{say.settings.pushShows}</span>
                <Segmented<PushLevel> name="push-level" label={say.settings.pushShows} value={p.level}
                  options={[['words', say.settings.pushLevelWords], ['name', say.settings.pushLevelName], ['nothing', say.settings.pushLevelNothing]]} onChange={(value) => void setLevel(value)} />
                <p class="hint">{say.settings.pushPreviewLead}</p>
                <div class="push-preview" data-push-preview="" aria-live="polite"><span class="push-mark" aria-hidden="true">G</span>
                  <span class="t"><b>{say.settings.pushPreview[p.level][0]}</b><small>{say.settings.pushPreview[p.level][1]}</small></span></div>
              </div>) : null}
            {p.subscribed && p.level === 'words' ? <p class="hint" data-push-words-note="">{say.settings.pushWordsNote}</p> : null}
          </>)}
      <p class="hint" role="status" data-push-status="">{status}</p>
    </div>
  );
}

/** Whether this browser rings for calls (`calls/here.ts`): only in a browser that can take them. */
function CallsCard() {
  const { browserCalls } = useSettings();
  const [, redraw] = useState(0);
  if (!browserCalls) return null;
  return (
    <>
      <h2 class="section">{say.settings.callsHeading}</h2>
      <div class="pick" data-calls-here=""><input type="checkbox" id="calls-here" checked={takesCallsHere(matchMedia('(pointer: coarse)').matches)}
        onChange={(e) => { chooseTakeCalls(e.currentTarget.checked); redraw((n) => n + 1); }} /><label for="calls-here">{say.settings.callsHere}</label></div>
      <p class="hint">{say.settings.callsHereNote}</p>
    </>
  );
}

export function NotificationsPart() {
  const { store, desktop } = useSettings();
  const push = store.push.value;
  return (
    <>
      {desktop !== undefined ? <DesktopCard desktop={desktop} /> : push === null ? <p class="hint" data-push-unsupported="">{say.settings.pushUnsupported}</p> : <PushCard p={push} />}
      <CallsCard />
    </>
  );
}
