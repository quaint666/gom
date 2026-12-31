/** Settings › Mã hóa: when the recovery key was set up, checking a typed one, and making a new one (docs/encryption.md §6). */
import { useRef, useState } from 'preact/hooks';
import type { Failure, User } from '../api.js';
import type { NewKey } from '../keys/flow.js';
import { isComputer } from '../computer.js';
import { askForKeys } from '../keys-gate.js';
import { isRecoveryKeyAsWritten } from '../keys/recovery.js';
import { say } from '../say.js';
import { useOnce } from '../view/hooks.js';
import { NewRecoveryKey } from '../view/recovery.js';
import { ScanForKeys } from '../view/scanforkeys.js';
import { ErrorBox } from '../view/ui.js';
import { useSettings } from './context.js';
import { LinkDevice } from './linkdevice.js';
import { ReplaceKeys } from './replacekeys.js';

export function EncryptionPart({ u }: { u: User }) {
  const { api, encryption, busy, start, stop } = useSettings();
  /** Undefined until asked; null when this person has set nothing up. */
  const [since, setSince] = useState<string | null>();
  const [typed, setTyped] = useState('');
  const [checked, setChecked] = useState('');
  const [password, setPassword] = useState('');
  const [next, setNext] = useState<NewKey<[password: string]> | null>(null);
  const [status, setStatus] = useState('');
  const [computer] = useState(isComputer);
  /** A phone or tablet without the keys, scanning a computer's code for them. */
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const [notPassword, setNotPassword] = useState(false);
  /** Whether this device holds the keys; a person may have put the question off (E2E-23). */
  const [here, setHere] = useState(true);
  /** Whether it has keys to replace a lost device's from: the person's own, or ones set aside (E2E-64). */
  const [holds, setHolds] = useState(false);
  const [replacing, setReplacing] = useState(false);
  /** A new key was saved and not taken: said until acknowledged (E2E-24). */
  const [unused, setUnused] = useState(false);
  /** A new key already shown and saved, not yet taken: it is the one offered again, as it may be in the password manager now. */
  const unsent = useRef<NewKey<[password: string]> | null>(null);

  async function load(): Promise<void> {
    const result = await api.keys();
    if (!result.ok) { setError(result); return; }
    const kept = await encryption!.store.load(u.id).catch(() => null);
    setHere(kept !== null && kept.aside !== true && kept.pending === undefined);
    setHolds(kept !== null && kept.pending === undefined);
    setSince(result.data.backup === null ? null : new Date(result.data.backup.updatedAt).toLocaleDateString(say.locale));
  }
  useOnce(() => void load());
  if (encryption === undefined) return null;
  const deps = { api, store: encryption.store };

  /** One act at a time over all of Settings, so it must always be let go, whatever the browser throws. */
  async function act(run: () => Promise<void>): Promise<void> {
    if (!start()) return;
    setError(null); setNotPassword(false);
    try { await run(); } catch { setStatus(say.keys.unavailable); } finally { stop(); }
  }

  function check(event: Event): void {
    event.preventDefault();
    void act(async () => {
      setChecked('');
      const result = await (await encryption!.load()).checkKey(deps, u.id, typed);
      if (typeof result === 'boolean') setChecked(result ? say.keys.checkRight : say.keys.checkWrong); else setError(result);
    });
  }

  function change(event: Event): void {
    event.preventDefault();
    if (password === '') return;
    void act(async () => {
      setStatus('');
      // A password manager may fill the recovery key in here: it must not reach the server.
      if (isRecoveryKeyAsWritten(password)) { setNotPassword(true); return; }
      if (unsent.current !== null) { setNext(unsent.current); return; }
      const replace = await (await encryption!.load()).beginReplaceKey(deps, u.id);
      if ('finish' in replace) setNext(replace);
      else if (replace.error === 'no_keys') setStatus(say.keys.noneHere);
      else setError(replace);
    });
  }

  const finish = (key: NewKey<[password: string]>) => act(async () => {
    const sent = await key.finish(password);
    if (sent.ok) { unsent.current = null; setNext(null); setPassword(''); setTyped(''); setChecked(''); setStatus(say.keys.changed); await load(); return; }
    const gone = sent.error === 'keys_changed' || sent.error === 'backup_changed';
    if (gone) setUnused(true); else setError(sent);
    if (sent.error === 'network' || sent.error === 'server') return;   // the key stays on screen, to send again
    // A wrong password keeps the same key for the next try; keys changed elsewhere make it useless.
    unsent.current = sent.error === 'wrong_password' || sent.error === 'too_many_attempts' ? key : null;
    setNext(null); setPassword('');
  });

  if (replacing) return <ReplaceKeys u={u} close={() => { setReplacing(false); void load(); }} />;
  if (next !== null) {
    return (
      <div class="tinted">
        <NewRecoveryKey gomId={u.gomId} recoveryKey={next.recoveryKey} made={next.made} inApp={encryption.inApp} showing={encryption.showing} busy={busy} failure={error} onSaved={() => void finish(next)} />
        <button class="btn secondary" type="button" disabled={busy} onClick={() => { unsent.current = null; setNext(null); setPassword(''); setError(null); }}>{say.common.cancel}</button>
      </div>
    );
  }
  if (scanning) {
    // With the keys here, Chats is loaded anew, as after the recovery key.
    return (
      <div class="tinted">
        <ScanForKeys encryption={encryption} api={api} userId={u.id} done={() => askForKeys(encryption, u.id)} cancel={() => setScanning(false)} />
      </div>
    );
  }
  return (
    <div class="tinted">
      <ErrorBox failure={error} />
      {notPassword ? <div class="alert" role="alert"><div>{say.keys.notPassword}</div></div> : null}
      {unused ? <>
        <div class="alert" role="alert"><div>{say.keys.unused}</div></div>
        <button class="btn secondary" type="button" data-understood="" onClick={() => setUnused(false)}>{say.keys.understood}</button>
      </> : null}
      {since === undefined || since === null || here ? null : (
        <div class="card">
          <p class="hint">{say.keys.noneOnDevice}</p>
          <button class="btn" type="button" data-enter-key="" onClick={() => askForKeys(encryption, u.id)}>{say.keys.enterNow}</button>
          {computer ? null : <button class="btn secondary" type="button" data-scan-code="" onClick={() => setScanning(true)}>{say.link.scanComputer}</button>}
        </div>)}
      {since === undefined ? null : since === null ? <p class="hint">{say.keys.notYet}</p> : <>
        {here ? <LinkDevice u={u} /> : null}
        <h2 class="section">{say.keys.recoveryKey}</h2>
        <form class="card" data-check-key="" onSubmit={check}>
          <input type="text" autocomplete="username" value={say.keys.managerName(u.gomId)} readOnly hidden />
          <p class="hint">{say.keys.since(since)}</p>
          <div class="field"><label for="check-key">{say.keys.checkLabel}</label>
            <div class="input"><input id="check-key" type="password" autocomplete="current-password" spellcheck={false} value={typed} onInput={(e) => setTyped(e.currentTarget.value)} /></div></div>
          <button class="btn secondary" type="submit" disabled={busy}>{say.keys.check}</button>
          <p class="hint" role="status">{checked}</p>
        </form>
        {here ? <><h2 class="section">{say.keys.changeTitle}</h2>
        <form class="card" data-change-key="" onSubmit={change}>
          <input type="text" autocomplete="username" value={u.gomId} readOnly hidden />
          <p class="hint">{say.keys.changeNote}</p>
          <div class="field"><label for="change-password">{say.keys.password}</label>
            <div class="input"><input id="change-password" type="password" autocomplete="current-password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} /></div></div>
          <button class="btn secondary" type="submit" disabled={busy}>{say.keys.makeNew}</button>
          <p class="hint" role="status">{status}</p>
        </form></> : null}
        {holds ? <button class="btn secondary danger-text" type="button" data-lost-keys="" onClick={() => setReplacing(true)}>{say.keys.lostButton}</button> : null}
      </>}
    </div>
  );
}
