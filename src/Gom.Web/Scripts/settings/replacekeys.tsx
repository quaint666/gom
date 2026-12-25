/**
 * Settings › Mã hóa › a lost or stolen device (E2E-64, E2E-65): the passwords, then the new recovery key, saved and checked, and
 * only then anything sent. The work is e2e.js's (`e2e/replace.ts`).
 */
import { useRef, useState } from 'preact/hooks';
import type { Failure, User } from '../api.js';
import type { Replacement } from '../e2e/replace.js';
import { isRecoveryKeyAsWritten } from '../keys/recovery.js';
import { say } from '../say.js';
import { passwordHint } from '../text.js';
import { NewRecoveryKey } from '../view/recovery.js';
import { CodeField, ErrorBox } from '../view/ui.js';
import { BackupCodeCard } from './backup.js';
import { useSettings } from './context.js';

/** Refusals that leave the key on screen: no answer came, so the same is sent again. */
const UNANSWERED: ReadonlySet<string> = new Set(['network', 'server', 'unknown']);

export function ReplaceKeys({ u, close }: { u: User; close: () => void }) {
  const { encryption, busy, start, stop, signIn } = useSettings();
  const [password, setPassword] = useState('');
  const [next, setNext] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<Failure | null>(null);
  const [notPassword, setNotPassword] = useState(false);
  const [showing, setShowing] = useState(false);
  const [unused, setUnused] = useState(false);
  const [done, setDone] = useState<{ backupCode?: string } | null>(null);
  /** The same new keys for every try, so the recovery key the person saved stays the right one. */
  const made = useRef<Replacement | null>(null);
  const saved = useRef(false);

  function forget(): void {
    made.current = null;
    saved.current = false;
    setShowing(false);
  }

  /** One act at a time over all of Settings. */
  async function act(run: () => Promise<void>): Promise<void> {
    if (!start()) return;
    setError(null); setNotPassword(false);
    try { await run(); } catch { setError({ ok: false, status: 0, error: 'unknown' }); } finally { stop(); }
  }

  async function send(): Promise<void> {
    const sent = await made.current!.finish(password, next, u.twoStep === true ? code : undefined);
    if (sent.ok) { setDone(sent.data ?? {}); setShowing(false); return; }
    if (sent.error === 'unauthorized') { signIn(); return; }
    if (sent.error === 'keys_changed') { forget(); setUnused(true); return; }
    setError(sent);
    if (UNANSWERED.has(sent.error)) return;
    setShowing(false);
    setCode('');
    if (sent.error === 'wrong_password') setPassword('');
  }

  function ask(event: Event): void {
    event.preventDefault();
    if (password === '' || next === '' || (u.twoStep === true && code === '')) return;
    void act(async () => {
      // A password manager may fill the recovery key in here: said before a new key is shown, not after it is saved.
      if (isRecoveryKeyAsWritten(password) || isRecoveryKeyAsWritten(next)) { setNotPassword(true); return; }
      if (made.current === null) {
        const begun = await encryption!.replace(u.id);
        if (!('finish' in begun)) { if (begun.error === 'unauthorized') signIn(); else setError(begun); return; }
        made.current = begun;
      }
      if (saved.current) await send(); else setShowing(true);
    });
  }

  const onSaved = () => { saved.current = true; void act(send); };

  if (done !== null) {
    return (
      <div class="tinted" data-replaced="">
        <p class="hint" role="status">{say.keys.replaced}</p>
        {done.backupCode === undefined ? null : <BackupCodeCard code={done.backupCode} done={() => setDone({})} />}
        <button class="btn secondary" type="button" onClick={close}>{say.common.back}</button>
      </div>
    );
  }
  if (showing && made.current !== null) {
    return (
      <div class="tinted">
        <NewRecoveryKey gomId={u.gomId} recoveryKey={made.current.recoveryKey} made={made.current.made} inApp={encryption!.inApp} showing={encryption!.showing} busy={busy} failure={error} onSaved={onSaved} />
        <button class="btn secondary" type="button" data-replace-cancel="" disabled={busy} onClick={() => { forget(); setError(null); close(); }}>{say.common.cancel}</button>
      </div>
    );
  }
  return (
    <div class="tinted">
      {unused ? <>
        <div class="alert" role="alert"><div>{say.keys.unused}</div></div>
        <button class="btn secondary" type="button" data-understood="" onClick={() => setUnused(false)}>{say.keys.understood}</button>
      </> : null}
      <h2 class="section">{say.keys.lostTitle}</h2>
      <form class="card" data-replace="" onSubmit={ask}>
        <p class="hint">{say.keys.lostNote}</p>
        <p class="hint">{say.keys.lostManager}</p>
        <ErrorBox failure={error} />
        {notPassword ? <div class="alert" role="alert"><div>{say.keys.notPassword}</div></div> : null}
        <input type="text" autocomplete="username" value={u.gomId} readOnly hidden />
        <div class="field"><label for="replace-password">{say.keys.password}</label>
          <div class="input"><input id="replace-password" type="password" autocomplete="current-password" required value={password} onInput={(e) => setPassword(e.currentTarget.value)} /></div></div>
        <div class="field"><label for="replace-new-password">{say.keys.newPassword}</label>
          <div class="input"><input id="replace-new-password" type="password" autocomplete="new-password" required value={next} onInput={(e) => setNext(e.currentTarget.value)} /></div>
          <p class="hint">{passwordHint(u.twoStep === true)}</p></div>
        {u.twoStep === true ? <CodeField id="replace-code" value={code} onInput={setCode} /> : null}
        <button class="btn danger" type="submit" disabled={busy}>{say.keys.replace}</button>
      </form>
      <button class="btn secondary" type="button" data-replace-cancel="" disabled={busy} onClick={() => { forget(); close(); }}>{say.common.cancel}</button>
    </div>
  );
}

