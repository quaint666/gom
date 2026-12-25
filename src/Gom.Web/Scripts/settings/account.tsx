import { useState } from 'preact/hooks';
import { limits } from '../limits.js';
import type { Failure, SessionInfo, TwoStepKey, User } from '../api.js';
import { say } from '../say.js';
import { passwordHint } from '../text.js';
import { forgetTyped } from '../typed.js';
import { formatTime } from '../ui.js';
import { noSpellcheck as noSpelling } from '../view/attrs.js';
import { CodeField, ErrorBox, PasswordField } from '../view/ui.js';
import { useSettings } from './context.js';
import { NOT_ME } from '../chat/accountnotices.js';
import { loadLists } from './store.js';
import { BackupCodeCard, takeBackupCode } from './backup.js';

type Shown = { shown: boolean; toggleShown: () => void };

/** One signed-in device. Signing another one out opens the password field under it: only the person themselves may do that. */
function SessionRow({ u, s, open, setOpen, shown, toggleShown }: { u: User; s: SessionInfo; open: boolean; setOpen: (id: string | null) => void } & Shown) {
  const { api, store, busy, start, stop } = useSettings();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<Failure | null>(null);
  const toggle = (on: boolean) => { setPassword(''); setError(null); setOpen(on ? s.id : null); };

  async function end(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    setError(null);
    const result = await api.endSession(s.id, password);
    stop();
    if (!result.ok) { setError(result); return; }
    setOpen(null);
    await loadLists(api, store);
  }

  return (
    <li class="li" data-session={s.id}>
      <div class="t">
        <b>{s.deviceLabel}{s.current ? <span class="tag">{say.settings.thisDevice}</span> : null}</b>
        <small>{say.settings.signedInAt(formatTime(s.createdAt))}</small>
        <small>{say.settings.lastSeen(formatTime(s.lastSeenAt))}</small>
      </div>
      {s.current || open ? null : <button class="btn secondary small" type="button" onClick={() => toggle(true)}>{say.settings.signOutDevice}</button>}
      {open ? (
        <form class="ask stacked" data-end-session="" onSubmit={(e) => void end(e)}>
          <ErrorBox failure={error} />
          <input class="sr-only" name="username" type="text" autocomplete="username" readOnly tabindex={-1} aria-hidden="true" value={u.gomId} />
          <PasswordField label={say.account.password} name="end-password" autocomplete="current-password" value={password} shown={shown} onInput={setPassword} onToggle={toggleShown} />
          <button class="btn secondary danger-text" type="submit" disabled={busy}>{say.settings.signOutDevice}</button>
          <button class="btn secondary" type="button" data-end-cancel="" onClick={() => toggle(false)}>{say.common.cancel}</button>
        </form>) : null}
    </li>
  );
}

/** Every other device at once, with the password once; then what is still worth doing (ACC-30). */
function OthersCard({ u, others, shown, toggleShown }: { u: User; others: boolean } & Shown) {
  const { api, store, busy, start, stop, encryption } = useSettings();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [ended, setEnded] = useState<number | null>(null);
  const [error, setError] = useState<Failure | null>(null);
  const toggle = (on: boolean) => { setPassword(''); setError(null); setOpen(on); };

  async function end(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    setError(null);
    // Named, so the server leaves it even before Chats has tied it to this session.
    const own = await encryption?.store.load(u.id).catch(() => null);
    const result = await api.endOtherSessions(password, own?.identity.deviceId);
    stop();
    if (!result.ok) { setError(result); return; }
    toggle(false); setEnded(result.data.ended);
    await loadLists(api, store);
  }

  /** To the password form above, ready to type. */
  function toPassword(event: Event): void {
    const field = (event.currentTarget as HTMLElement).closest('.part')?.querySelector<HTMLInputElement>('[data-password] input[name="current"]');
    field?.focus();
    field?.scrollIntoView?.({ block: 'center' });
  }

  if (ended !== null) {
    return (
      <div class="card" data-others-ended="">
        <p class="hint" role="status">{say.settings.othersEnded(ended)} {say.settings.othersEndedNote}</p>
        {encryption === undefined ? null : <>
          <p class="hint" data-lost-device="">{say.settings.lostDevice}</p>
          <a class="btn secondary" href="/settings/encryption" data-replace-keys="">{say.keys.lostButton}</a>
        </>}
        <button class="btn secondary" type="button" data-change-password="" onClick={toPassword}>{say.settings.changePasswordNow}</button>
      </div>);
  }
  if (!others) return null;
  return open ? (
    <form class="card" data-end-others="" onSubmit={(e) => void end(e)}>
      <ErrorBox failure={error} />
      <input class="sr-only" name="username" type="text" autocomplete="username" readOnly tabindex={-1} aria-hidden="true" value={u.gomId} />
      <PasswordField label={say.account.password} name="end-others-password" autocomplete="current-password" value={password} shown={shown} onInput={setPassword} onToggle={toggleShown} />
      <button class="btn secondary danger-text" type="submit" disabled={busy}>{say.settings.signOutOthers}</button>
      <button class="btn secondary" type="button" data-end-others-cancel="" onClick={() => toggle(false)}>{say.common.cancel}</button>
    </form>
  ) : <button class="btn secondary" type="button" data-sign-out-others="" onClick={() => toggle(true)}>{say.settings.signOutOthers}</button>;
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
        <p class="hint">{say.settings.signInClosedNote(limits().signInTries)}</p>
        <ErrorBox failure={error} />
        <input class="sr-only" name="username" type="text" autocomplete="username" readOnly tabindex={-1} aria-hidden="true" value={u.gomId} />
        <PasswordField label={say.account.password} name="reopen-password" autocomplete="current-password" value={password} shown={shown} onInput={setPassword} onToggle={toggleShown} />
        <button class="btn secondary" type="submit" disabled={busy}>{say.settings.signInReopen}</button>
      </form>
    </div>
  );
}

/** Two-step sign-in (Settings › Account): what it is and a button to start; the key to add; or, when on, the way to turn it off. */
function TwoStepCard({ u, shown, toggleShown, backup, setBackup }: { u: User; shown: boolean; toggleShown: () => void; backup: string | null; setBackup: (code: string | null) => void }) {
  const { api, store, busy, start, stop } = useSettings();
  const [key, setKey] = useState<TwoStepKey | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState<Failure | null>(null);
  /** On a phone the authenticator app is on the same device: it opens first, and the QR code (for another phone) is folded away. */
  const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

  const fields = (digitsOnly: boolean) => (
    <>
      <CodeField value={code} onInput={setCode} digitsOnly={digitsOnly} />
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
    store.user.value = { ...store.user.value!, twoStep: true }; setKey(null); setPassword(''); setStatus(say.settings.twoStepNowOn); setBackup(result.data.backupCode);
    await loadLists(api, store);
  }

  async function turnOff(): Promise<void> {
    if (!start()) return;
    setError(null); setStatus('');
    const result = await api.twoStepOff(code, password);
    stop(); setCode('');
    if (!result.ok) { setError(result); return; }
    store.user.value = { ...store.user.value!, twoStep: false }; setBackup(null); setPassword(''); setStatus(say.settings.twoStepNowOff);
    await loadLists(api, store);
  }

  async function makeBackup(): Promise<void> {
    if (!start()) return;
    setError(null); setStatus('');
    const result = await api.newBackupCode(code, password);
    stop(); setCode('');
    if (!result.ok) { setError(result); return; }
    setPassword(''); setBackup(result.data.backupCode);
  }

  return (
    <>
      <h2 class="section">{say.settings.twoStep}</h2>
      {backup === null ? null : <BackupCodeCard code={backup} done={() => setBackup(null)} />}
      {u.twoStep === true ? (
        // Two acts share these fields, one of them destructive, so Enter does neither.
        <form key="on" class="card" data-two-step="on" onSubmit={(e) => e.preventDefault()}>
          <ErrorBox failure={error} />
          <p class="hint">{say.settings.twoStepOnNote} {say.settings.othersSignedOut}</p>
          {fields(false)}
          <button class="btn secondary" type="button" data-new-backup="" disabled={busy} onClick={() => void makeBackup()}>{say.settings.newBackup}</button>
          <button class="btn secondary danger-text" type="button" data-two-step-turn-off="" disabled={busy} onClick={() => void turnOff()}>{say.settings.twoStepTurnOff}</button>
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
          <p class="hint">{say.settings.twoStepConfirm} {say.settings.othersSignedOut}</p>
          {fields(true)}
          <button class="btn" type="submit" disabled={busy}>{say.settings.twoStepTurnOn}</button>
          <button class="btn secondary" type="button" data-two-step-cancel="" onClick={() => { setKey(null); setError(null); setCode(''); setPassword(''); }}>{say.common.cancel}</button>
        </form>)}
    </>
  );
}

/** Deleting the account, for good: opened first, then what it does, then the person's Gom ID and password before the button works. */
function DeleteCard({ u, shown, toggleShown }: { u: User } & Shown) {
  const { api, go, store, busy, start, stop, encryption } = useSettings();
  const [confirm, setConfirm] = useState('');
  const [password, setPassword] = useState('');
  const typed = confirm.trim().replace(/^@/, '').toLowerCase();

  async function deleteAccount(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    store.error.value = null;
    const result = await api.deleteAccount(confirm.trim(), password);
    stop();
    if (result.ok) { forgetTyped(u.gomId); await encryption?.store.wipe(u.id).catch(() => undefined); go('/sign-in'); return; }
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
          <input class="sr-only" name="username" type="text" autocomplete="username" readOnly tabindex={-1} aria-hidden="true" value={u.gomId} />
          <PasswordField label={say.account.password} name="delete-password" autocomplete="current-password" value={password} shown={shown} onInput={setPassword} onToggle={toggleShown} />
          <button class="btn danger arm" type="submit" data-delete-button="" disabled={busy || typed !== u.gomId || password.length === 0}>{say.settings.deleteForever}</button>
        </form>
      </details>
    </>
  );
}

/** True once, right after "Not me" on the chat page. */
function cameFromNotMe(): boolean {
  try {
    const was = sessionStorage.getItem(NOT_ME) === '1';
    sessionStorage.removeItem(NOT_ME);
    return was;
  } catch { return false; }
}

export function AccountPart({ u }: { u: User }) {
  const { api, store, busy, start, stop } = useSettings();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [code, setCode] = useState('');
  const [shown, setShown] = useState(false);
  const [status, setStatus] = useState('');
  const [ending, setEnding] = useState<string | null>(null);
  const [backup, setBackup] = useState(takeBackupCode);
  const [notMe] = useState(cameFromNotMe);
  const toggleShown = () => setShown((on) => !on);

  async function savePassword(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    store.error.value = null; setStatus('');
    const result = u.twoStep === true ? await api.changePassword(current, next, code) : await api.changePassword(current, next);
    stop(); setCode('');
    if (!result.ok) { store.error.value = result; return; }
    if (result.data) setBackup(result.data.backupCode);
    setCurrent(''); setNext(''); setStatus(say.settings.passwordChanged);
    await loadLists(api, store);
  }

  return (
    <>
      {u.signInClosed === true ? <SignInClosedCard u={u} shown={shown} toggleShown={toggleShown} /> : null}
      {notMe ? <p class="note" role="status" data-not-me-note="">{say.accountNotices.ended}</p> : null}
      <h2 class="section">{say.settings.password}</h2>
      <form class="card" data-password="" onSubmit={savePassword}>
        <input class="sr-only" name="username" type="text" autocomplete="username" readOnly tabindex={-1} aria-hidden="true" value={u.gomId} />
        <PasswordField label={say.settings.currentPassword} name="current" autocomplete="current-password" value={current} shown={shown} onInput={setCurrent} onToggle={toggleShown} />
        <PasswordField label={say.settings.newPassword} name="password" autocomplete="new-password" value={next} shown={shown}
          hint={`${passwordHint(u.twoStep === true)} ${say.settings.othersSignedOut}`} onInput={setNext} onToggle={toggleShown} />
        {u.twoStep === true ? <CodeField id="password-code" value={code} onInput={setCode} /> : null}
        <button class="btn" type="submit" disabled={busy}>{say.settings.changePassword}</button>
        <p class="hint" role="status" data-password-status="">{status}</p>
      </form>
      <h2 class="section">{say.settings.devices}</h2>
      <ul class="list">{store.sessions.value.map((s) => <SessionRow key={s.id} u={u} s={s} open={ending === s.id} setOpen={setEnding} shown={shown} toggleShown={toggleShown} />)}</ul>
      <OthersCard u={u} others={store.sessions.value.some((s) => !s.current)} shown={shown} toggleShown={toggleShown} />
      <TwoStepCard u={u} shown={shown} toggleShown={toggleShown} backup={backup} setBackup={setBackup} />
      {u.isOwner ? null : <DeleteCard u={u} shown={shown} toggleShown={toggleShown} />}
    </>
  );
}
