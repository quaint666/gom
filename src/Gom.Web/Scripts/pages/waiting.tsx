import { useState } from 'preact/hooks';
import type { Api, Failure, User } from '../api.js';
import { say } from '../say.js';
import { useOnce } from '../view/hooks.js';
import { mountView } from '../view/mount.js';
import { Brand, ErrorBox, Gate } from '../view/ui.js';

/**
 * All someone who asked to join sees until the owner answers: waiting (check again, sign out) or refused (take the request back,
 * sign out). It checks again by itself when the person comes back to the page, never on a timer.
 */
export function mountWaiting(root: HTMLElement, api: Api, go: (path: string) => void, me: User, onShown: (check: () => void) => void): void {
  mountView(root, <Waiting api={api} go={go} me={me} onShown={onShown} />);
}

function Waiting({ api, go, me, onShown }: { api: Api; go: (path: string) => void; me: User; onShown: (check: () => void) => void }) {
  const [standing, setStanding] = useState(me.standing ?? 'pending');
  const [status, setStatus] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Failure | null>(null);

  /** Approved: the welcome page, then the whole app. Still waiting: says so. Refused meanwhile: shows that. */
  async function check(): Promise<void> {
    setBusy(true); setError(null);
    const result = await api.me();
    // Leaving the page (sign-in, welcome): the buttons stay off until it has gone, so a second tap cannot do it twice.
    if (!result.ok) { if (result.error === 'unauthorized') { go('/sign-in'); return; } setBusy(false); setError(result); return; }
    if ((result.data.standing ?? 'member') === 'member') { go('/welcome'); return; }
    setBusy(false);
    setStanding(result.data.standing ?? 'pending');
    setStatus(say.waiting.stillWaiting);
  }

  async function withdraw(): Promise<void> {
    setBusy(true);
    const result = await api.withdrawSignUp();
    if (result.ok) { go('/sign-in'); return; }
    setBusy(false);
    setError(result);
  }

  async function signOut(): Promise<void> {
    setBusy(true);
    await api.signOut();
    go('/sign-in');
  }

  useOnce(() => { onShown(() => void check()); });

  return (
    <div class="page center" data-waiting={standing}>
      <Gate /><Brand />
      <ErrorBox failure={error} />
      {standing === 'refused' ? <>
        <div><h1>{say.waiting.refused}</h1><p class="lead">{say.waiting.refusedNote}</p></div>
        {asking
          ? <div class="card" role="group" aria-labelledby="withdraw-q">
            <p id="withdraw-q"><b>{say.waiting.withdrawQ}</b></p>
            <button class="btn danger" type="button" data-withdraw-yes="" disabled={busy} onClick={() => void withdraw()}>{say.waiting.withdraw}</button>
            <button class="btn secondary" type="button" data-withdraw-no="" onClick={() => setAsking(false)}>{say.common.cancel}</button>
          </div>
          : <button class="btn secondary" type="button" data-withdraw="" onClick={() => setAsking(true)}>{say.waiting.withdraw}</button>}</>
        : <>
          <div><h1>{say.waiting.sent}</h1><p class="lead">{say.waiting.sentNote}</p></div>
          <button class="btn" type="button" data-check="" disabled={busy} onClick={() => void check()}>{say.waiting.check}</button>
          {status === '' ? null : <p class="hint" role="status" data-waiting-status="">{status}</p>}</>}
      <button class="btn secondary" type="button" data-signout="" disabled={busy} onClick={() => void signOut()}>{say.common.signOut}</button>
      <p class="foot"><a href="/help" data-help-link="">{say.help.link}</a></p>
    </div>
  );
}
