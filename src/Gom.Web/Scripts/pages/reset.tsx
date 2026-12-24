import { useState } from 'preact/hooks';
import type { Api, Failure } from '../api.js';
import { say } from '../say.js';
import { keepBackupCode } from '../settings/backup.js';
import { passwordHint } from '../text.js';
import { useBusy, useOnce } from '../view/hooks.js';
import { mountView } from '../view/mount.js';
import { Brand, CodeField, DeadLink, ErrorBox, Gate, LanguageChoice, PasswordField } from '../view/ui.js';

type State = { kind: 'loading' } | { kind: 'dead' } | { kind: 'form'; gomId: string; twoStep: boolean };

export function mountReset(root: HTMLElement, api: Api, go: (path: string) => void, token: string): void {
  mountView(root, <Reset api={api} go={go} token={token} />);
}

function Reset({ api, go, token }: { api: Api; go: (path: string) => void; token: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [code, setCode] = useState('');
  const { busy, start, stop } = useBusy();
  const [error, setError] = useState<Failure | null>(null);

  useOnce(() => { void api.peekReset(token).then((result) => { setState(result.ok ? { kind: 'form', gomId: result.data.gomId, twoStep: result.data.twoStep === true } : { kind: 'dead' }); }); });

  async function onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    setError(null);
    const twoStep = state.kind === 'form' && state.twoStep;
    const result = twoStep ? await api.reset(token, password, code) : await api.reset(token, password);
    if (result.ok && result.data?.backupCode) { keepBackupCode(result.data.backupCode); go('/settings/account'); return; }
    if (result.ok) { go('/'); return; }
    stop(); setCode('');
    if (result.error === 'invalid_link') setState({ kind: 'dead' }); else setError(result);
  }

  if (state.kind === 'dead') return <DeadLink title={say.account.deadReset} body={say.account.deadResetNote} />;
  if (state.kind === 'loading') return <div class="page"><Gate /><Brand /></div>;
  return (
    <div class="page door">
      <Gate /><Brand />
      <div><h1>{say.account.resetTitle}</h1><p class="lead">{say.account.resetFor} <b>@{state.gomId}</b>. {say.account.resetNote}</p></div>
      <form onSubmit={onSubmit}>
        <ErrorBox failure={error} />
        <input class="sr-only" name="username" type="text" autocomplete="username" readOnly tabindex={-1} aria-hidden="true" value={state.gomId} />
        <PasswordField label={say.settings.newPassword} autocomplete="new-password" value={password} shown={shown} hint={passwordHint(state.twoStep)}
          onInput={setPassword} onToggle={() => setShown(!shown)} />
        {state.twoStep ? <CodeField value={code} onInput={setCode} /> : null}
        <button class="btn" type="submit" disabled={busy}>{say.account.savePassword}</button>
      </form>
      <div class="door-foot">
        <LanguageChoice />
        <p class="legal"><a href="/help" data-help-link="">{say.help.link}</a><span aria-hidden="true">·</span><a href="/privacy" data-policy-link="">{say.account.policy}</a></p>
      </div>
    </div>
  );
}
