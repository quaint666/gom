import { useState } from 'preact/hooks';
import type { Failure, SessionInfo, TwoStepKey, User } from '../api.js';
import { say } from '../say.js';
import { passwordHint } from '../text.js';
import { formatTime } from '../ui.js';
import { noSpellcheck as noSpelling } from '../view/attrs.js';
import { CodeField, ErrorBox, PasswordField } from '../view/ui.js';
import { useSettings } from './context.js';
import { loadLists } from './store.js';

function SessionRow({ s, end }: { s: SessionInfo; end: (id: string) => void }) {
  return (
    <li class="li" data-session={s.id}>
      <div class="t">
        <b>{s.deviceLabel}{s.current ? <span class="tag">{say.settings.thisDevice}</span> : null}</b>
        <small>{say.settings.lastSeen(formatTime(s.lastSeenAt))}</small>
      </div>
      {s.current ? null : <button class="btn secondary small" type="button" onClick={() => end(s.id)}>{say.settings.signOutDevice}</button>}
    </li>
  );
}

/** Shown only while too many wrong tries keep new devices out: what happened, and the button that lets them try again. */
function SignInClosedCard({ u, shown, toggleShown }: { u: User; shown: boolean; toggleShown: () => void }) {
  const { api, store, busy, start, stop } = useSettings();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<Failure | null>(null);
  async function reopen(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    setError(null);
    const result = await api.reopenSignIn(password);
    stop();
    if (result.ok) store.user.value = { ...store.user.value!, signInClosed: false }; else setError(result);
  }
  return (
    <div class="tinted" data-sign-in-closed="">
      <h2 class="section">{say.settings.signInClosedTitle}</h2>
      <form class="card" onSubmit={(e) => void reopen(e)}>
        <p class="hint">{say.settings.signInClosedNote}</p>
        <ErrorBox failure={error} />
        <input class="sr-only" name="username" type="text" autocomplete="username" readOnly tabindex={-1} aria-hidden="true" value={u.gomId} />
        <PasswordField label={say.account.password} name="reopen-password" autocomplete="current-password" value={password} shown={shown} onInput={setPassword} onToggle={toggleShown} />
        <button class="btn secondary" type="submit" disabled={busy}>{say.settings.signInReopen}</button>
      </form>
    </div>
  );
}

/** Two-step sign-in (Settings › Account): what it is and a button to start; the key to add; or, when on, the way to turn it off. */
function TwoStepCard({ u, shown, toggleShown }: { u: User; shown: boolean; toggleShown: () => void }) {
  const { api, store, busy, start, stop } = useSettings();
  const [key, setKey] = useState<TwoStepKey | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState<Failure | null>(null);
  /** On a phone the authenticator app is on the same device: it opens first, and the QR code (for another phone) is folded away. */
  const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

  const fields = (
    <>
      <CodeField value={code} onInput={setCode} />
      <input class="sr-only" name="username" type="text" autocomplete="username" readOnly tabindex={-1} aria-hidden="true" value={u.gomId} />
      <PasswordField label={say.account.password} name="two-step-password" autocomplete="current-password" value={password} shown={shown}
        onInput={setPassword} onToggle={toggleShown} />
    </>
  );

  async function begin(): Promise<void> {
    if (!start()) return;
    setError(null); setStatus('');
    const result = await api.twoStepNew();
    stop();
    if (result.ok) setKey(result.data); else setError(result);
  }

  async function turnOn(event: Event): Promise<void> {
    event.preventDefault();
    if (key === null || !start()) return;
    setError(null);
    const result = await api.twoStepOn(key.key, code, password);
    stop(); setCode('');
    if (!result.ok) { setError(result); return; }
    store.user.value = { ...store.user.value!, twoStep: true }; setKey(null); setPassword(''); setStatus(say.settings.twoStepNowOn);
  }

  async function turnOff(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    setError(null); setStatus('');
    const result = await api.twoStepOff(code, password);
    stop(); setCode('');
    if (!result.ok) { setError(result); return; }
    store.user.value = { ...store.user.value!, twoStep: false }; setPassword(''); setStatus(say.settings.twoStepNowOff);
  }

  return (
    <>
      <h2 class="section">{say.settings.twoStep}</h2>
      {u.twoStep === true ? (
        <form key="on" class="card" data-two-step="on" onSubmit={(e) => void turnOff(e)}>
          <ErrorBox failure={error} />
          <p class="hint">{say.settings.twoStepOnNote}</p>
          {fields}
          <button class="btn secondary danger-text" type="submit" disabled={busy}>{say.settings.twoStepTurnOff}</button>
          <p class="hint" role="status" data-two-step-status="">{status}</p>
        </form>)
      : key === null ? (
        <div key="off" class="card" data-two-step="off">
          <p class="hint">{say.settings.twoStepOffNote}</p>
          <button class="btn secondary" type="button" data-two-step-start="" disabled={busy} onClick={() => void begin()}>{say.settings.twoStepStart}</button>
          <ErrorBox failure={error} />
          <p class="hint" role="status" data-two-step-status="">{status}</p>
        </div>)
      : (
        <form key="setup" class="card" data-two-step="setup" onSubmit={(e) => void turnOn(e)}>
          <ErrorBox failure={error} />
          <p class="hint">{phone ? say.settings.twoStepOnPhone : say.settings.twoStepScan}</p>
          {phone ? <a class="btn" href={key.uri} data-two-step-app="">{say.settings.twoStepOpenApp}</a> : null}
          <details class="qr-box" data-two-step-qr-box="" open={!phone}>
            <summary>{phone ? say.settings.twoStepOtherPhone : say.settings.twoStepQrShow}</summary>
            <img class="qr" src={key.qr} alt={say.settings.twoStepQr} width={200} height={200} data-two-step-qr="" />
          </details>
          <p class="key"><small>{say.settings.twoStepKey}</small> <code data-two-step-key="">{key.key.replace(/(.{4})/g, '$1 ').trim()}</code></p>
          <p class="hint">{say.settings.twoStepConfirm}</p>
          {fields}
          <button class="btn" type="submit" disabled={busy}>{say.settings.twoStepTurnOn}</button>
          <button class="btn secondary" type="button" data-two-step-cancel="" onClick={() => { setKey(null); setError(null); setCode(''); setPassword(''); }}>{say.common.cancel}</button>
        </form>)}
    </>
  );
}

/** Deleting the account, for good: opened first, then what it does, then the person's own Gom ID typed out before the button works. */
function DeleteCard({ u }: { u: User }) {
  const { api, go, store, busy, start, stop, encryption } = useSettings();
  const [confirm, setConfirm] = useState('');
  const typed = confirm.trim().replace(/^@/, '').toLowerCase();

  async function deleteAccount(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    store.error.value = null;
    const result = await api.deleteAccount(confirm.trim());
    stop();
    if (result.ok) { await encryption?.store.wipe(u.id).catch(() => undefined); go('/sign-in'); return; }
    store.error.value = result;
  }

  return (
    <>
      <h2 class="section">{say.settings.dangerZone}</h2>
      <details class="card danger-zone" data-delete-zone="">
        <summary class="btn danger">{say.settings.deleteOpen}</summary>
        <form data-delete-account="" onSubmit={deleteAccount}>
          <p class="hint">{say.settings.deleteNote}</p>
          <label for="delete-confirm">{say.settings.deleteConfirm(u.gomId)}</label>
          <div class="input"><input id="delete-confirm" name="confirm" type="text" autocomplete="off" autocapitalize="none" ref={noSpelling}
            value={confirm} onInput={(e) => setConfirm(e.currentTarget.value)} /></div>
          <button class="btn danger arm" type="submit" data-delete-button="" disabled={busy || typed !== u.gomId}>{say.settings.deleteForever}</button>
        </form>
      </details>
    </>
  );
}

export function AccountPart({ u }: { u: User }) {
  const { api, store, busy, start, stop } = useSettings();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [shown, setShown] = useState(false);
  const [status, setStatus] = useState('');
  const toggleShown = () => setShown((on) => !on);

  async function savePassword(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    store.error.value = null; setStatus('');
    const result = await api.changePassword(current, next);
    stop();
    if (!result.ok) { store.error.value = result; return; }
    setCurrent(''); setNext(''); setStatus(say.settings.passwordChanged);
    await loadLists(api, store);
  }

  async function endSession(id: string): Promise<void> {
    const result = await api.endSession(id);
    if (!result.ok) { store.error.value = result; return; }
    await loadLists(api, store);
  }

  return (
    <>
      {u.signInClosed === true ? <SignInClosedCard u={u} shown={shown} toggleShown={toggleShown} /> : null}
      <h2 class="section">{say.settings.password}</h2>
      <form class="card" data-password="" onSubmit={savePassword}>
        <input class="sr-only" name="username" type="text" autocomplete="username" readOnly tabindex={-1} aria-hidden="true" value={u.gomId} />
        <PasswordField label={say.settings.currentPassword} name="current" autocomplete="current-password" value={current} shown={shown} onInput={setCurrent} onToggle={toggleShown} />
        <PasswordField label={say.settings.newPassword} name="password" autocomplete="new-password" value={next} shown={shown}
          hint={`${passwordHint(u.twoStep === true)} ${say.settings.othersSignedOut}`} onInput={setNext} onToggle={toggleShown} />
        <button class="btn" type="submit" disabled={busy}>{say.settings.changePassword}</button>
        <p class="hint" role="status" data-password-status="">{status}</p>
      </form>
      <h2 class="section">{say.settings.devices}</h2>
      <ul class="list">{store.sessions.value.map((s) => <SessionRow key={s.id} s={s} end={(id) => void endSession(id)} />)}</ul>
      <TwoStepCard u={u} shown={shown} toggleShown={toggleShown} />
      {u.isOwner ? null : <DeleteCard u={u} />}
    </>
  );
}
