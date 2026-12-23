/** Settings › Mã hóa: when the recovery key was set up, checking a typed one, and making a new one (docs/encryption.md §6). */
import { useState } from 'preact/hooks';
import type { Failure, User } from '../api.js';
import type { NewKey } from '../keys/flow.js';
import { say } from '../say.js';
import { useOnce } from '../view/hooks.js';
import { NewRecoveryKey } from '../view/recovery.js';
import { ErrorBox } from '../view/ui.js';
import { useSettings } from './context.js';

export function EncryptionPart({ u }: { u: User }) {
  const { api, encryption, busy, start, stop } = useSettings();
  /** Undefined until asked; null when this person has set nothing up. */
  const [since, setSince] = useState<string | null>();
  const [typed, setTyped] = useState('');
  const [checked, setChecked] = useState('');
  const [password, setPassword] = useState('');
  const [next, setNext] = useState<NewKey<[password: string]> | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<Failure | null>(null);

  async function load(): Promise<void> {
    const result = await api.keys();
    if (!result.ok) { setError(result); return; }
    setSince(result.data.backup === null ? null : new Date(result.data.backup.updatedAt).toLocaleDateString(say.locale));
  }
  useOnce(() => void load());
  if (encryption === undefined) return null;
  const deps = { api, store: encryption.store };

  async function check(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    setError(null); setChecked('');
    const result = await (await encryption!.load()).checkKey(deps, u.id, typed);
    stop();
    if (typeof result === 'boolean') setChecked(result ? say.keys.checkRight : say.keys.checkWrong); else setError(result);
  }

  async function change(event: Event): Promise<void> {
    event.preventDefault();
    if (password === '' || !start()) return;
    setError(null); setStatus('');
    const replace = await (await encryption!.load()).beginReplaceKey(deps, u.id);
    stop();
    if ('finish' in replace) setNext(replace);
    else if (replace.error === 'no_keys') setStatus(say.keys.noneHere);
    else setError(replace);
  }

  async function finish(key: NewKey<[password: string]>): Promise<void> {
    if (!start()) return;
    setError(null);
    const sent = await key.finish(password);
    stop();
    if (sent.ok) { setNext(null); setPassword(''); setTyped(''); setChecked(''); setStatus(say.keys.changed); void load(); return; }
    setError(sent);
    // A wrong password, or the key changed elsewhere: start this again from the password.
    if (sent.error !== 'network' && sent.error !== 'server') { setNext(null); setPassword(''); }
  }

  if (next !== null) {
    return (
      <div class="tinted">
        <NewRecoveryKey gomId={u.gomId} recoveryKey={next.recoveryKey} inApp={encryption.inApp} busy={busy} failure={error} onSaved={() => void finish(next)} />
        <button class="btn secondary" type="button" onClick={() => { setNext(null); setPassword(''); setError(null); }}>{say.common.cancel}</button>
      </div>
    );
  }
  return (
    <div class="tinted">
      <ErrorBox failure={error} />
      {since === undefined ? null : since === null ? <p class="hint">{say.keys.notYet}</p> : <>
        <h2 class="section">{say.keys.recoveryKey}</h2>
        <form class="card" data-check-key="" onSubmit={(e) => void check(e)}>
          <p class="hint">{say.keys.since(since)}</p>
          <div class="field"><label for="check-key">{say.keys.checkLabel}</label>
            <div class="input"><input id="check-key" type="password" autocomplete="current-password" spellcheck={false} value={typed} onInput={(e) => setTyped(e.currentTarget.value)} /></div></div>
          <button class="btn secondary" type="submit" disabled={busy}>{say.keys.check}</button>
          <p class="hint" role="status">{checked}</p>
        </form>
        <h2 class="section">{say.keys.changeTitle}</h2>
        <form class="card" data-change-key="" onSubmit={(e) => void change(e)}>
          <p class="hint">{say.keys.changeNote}</p>
          <div class="field"><label for="change-password">{say.keys.password}</label>
            <div class="input"><input id="change-password" type="password" autocomplete="current-password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} /></div></div>
          <button class="btn secondary" type="submit" disabled={busy}>{say.keys.makeNew}</button>
          <p class="hint" role="status">{status}</p>
        </form>
      </>}
    </div>
  );
}
