/**
 * A new recovery key, shown once and then proved saved by typing its last four characters (docs/encryption.md §6): used before the
 * chats (keys-gate.tsx) and in Settings.
 */
import { useLayoutEffect, useState } from 'preact/hooks';
import type { Failure } from '../api.js';
import { desktopPort } from '../desktop.js';
import { say } from '../say.js';
import { ErrorBox } from './ui.js';

export interface NewRecoveryKeyProps {
  gomId: string;
  recoveryKey: string;
  made: Date;
  /** Inside the Android app, which cannot save a file the page makes. */
  inApp: boolean;
  /** Told while a key is on screen, so the page does not reload itself and lose it. */
  showing?: ((on: boolean) => void) | undefined;
  busy: boolean;
  failure: Failure | null;
  onSaved: () => void;
}

export function NewRecoveryKey({ gomId, recoveryKey, made, inApp, showing, busy, failure, onSaved }: NewRecoveryKeyProps) {
  const [proving, setProving] = useState(false);
  const [last, setLast] = useState('');
  const [wrong, setWrong] = useState(false);
  const [status, setStatus] = useState('');
  useLayoutEffect(() => { showing?.(true); return () => showing?.(false); }, []);
  /** Its own name, so a password manager adds it and writes over no older one. */
  const name = say.keys.managerName(gomId, made.toLocaleString(say.locale));
  /** Only Chromium can save a password for the page, and the Linux app's has nowhere to: elsewhere a button would do nothing. */
  const Credential = desktopPort() !== undefined ? undefined
    : (window as unknown as { PasswordCredential?: new (data: { id: string; password: string }) => Credential }).PasswordCredential;

  function prove(event: Event): void {
    event.preventDefault();
    const right = last.trim().toUpperCase() === recoveryKey.slice(-4);
    setWrong(!right);
    if (right) onSaved();
  }

  async function copy(): Promise<void> {
    try { await navigator.clipboard.writeText(recoveryKey); setStatus(say.keys.copied); } catch { setStatus(say.keys.copyFailed); }
  }

  /** The browser's own offer to save a password; it decides whether to ask. */
  function keep(event: Event): void {
    event.preventDefault();
    void navigator.credentials.store(new Credential!({ id: name, password: recoveryKey })).catch(() => undefined);
    setStatus(say.keys.managerAsked);
  }

  if (proving) {
    return (
      <>
        <div><h1>{say.keys.proveTitle}</h1><p class="lead">{say.keys.proveNote}</p></div>
        {wrong ? <div class="alert" role="alert"><div>{say.keys.proveWrong}</div></div> : null}
        <ErrorBox failure={failure} />
        <form class="card" data-confirm="" onSubmit={prove}>
          <div class="field"><label for="last-four">{say.keys.lastFour}</label>
            <div class="input"><input id="last-four" type="text" maxLength={4} autocomplete="off" autocapitalize="characters" spellcheck={false} value={last} onInput={(e) => setLast(e.currentTarget.value)} /></div></div>
          <button class="btn" type="submit" disabled={busy}>{say.keys.done}</button>
        </form>
        <button class="btn secondary" type="button" data-back="" disabled={busy} onClick={() => { setProving(false); setWrong(false); }}>{say.keys.seeAgain}</button>
      </>
    );
  }
  return (
    <>
      <div><h1>{say.keys.saveTitle}</h1><p class="lead">{say.keys.saveNote}</p></div>
      <div class="card">
        <p class="recovery">{recoveryKey.split('-').map((group, i) => <span key={i}>{group}</span>)}</p>
        <div class="actions">
          <button class="btn secondary" type="button" data-copy="" onClick={() => void copy()}>{say.keys.copy}</button>
          {inApp ? null : <a class="btn secondary" data-download="" download={say.keys.fileName} href={`data:text/plain;charset=utf-8,${encodeURIComponent(`${name}\n${recoveryKey}\n`)}`}>{say.keys.download}</a>}
        </div>
        {Credential === undefined ? <p class="hint">{say.keys.managerByHand}</p> : (
          <form data-password-manager="" onSubmit={keep}>
            <input type="text" autocomplete="username" value={name} readOnly hidden />
            <input type="password" autocomplete="new-password" value={recoveryKey} readOnly hidden />
            <button class="btn secondary" type="submit">{say.keys.manager}</button>
          </form>)}
        <p class="hint" role="status">{status}</p>
      </div>
      <p class="hint">{say.keys.neverAsks}</p>
      <button class="btn" type="button" data-saved="" onClick={() => setProving(true)}>{say.keys.saved}</button>
    </>
  );
}
