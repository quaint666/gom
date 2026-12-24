import { useLayoutEffect, useState } from 'preact/hooks';
import type { Api, Failure } from '../api.js';
import { parseRecoveryKey } from '../keys/recovery.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { keepBackupCode } from '../settings/backup.js';
import { useBusy, useOnce } from '../view/hooks.js';
import { mountView } from '../view/mount.js';
import { Brand, CodeField, ErrorBox, Gate, IdField, LanguageChoice, PasswordField } from '../view/ui.js';

/** Where to go after signing in: a path on this site, never another address. */
export function safeNext(next: string | null): string {
  return next !== null && /^\/(?![/\\])[^\s\\]*$/.test(next) ? next : '/';
}

export function mountSignIn(root: HTMLElement, api: Api, go: (path: string) => void, next: string | null = null): void {
  mountView(root, <SignIn api={api} go={go} next={next} />);
}

function SignIn({ api, go, next }: { api: Api; go: (path: string) => void; next: string | null }) {
  const [gomId, setGomId] = useState('');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  /** "Quên mật khẩu?" was tapped: the note on how to get a reset link is shown. */
  const [forgot, setForgot] = useState(false);
  const { busy, start, stop } = useBusy();
  const [error, setError] = useState<Failure | null>(null);
  /** Whether the owner lets people ask to join; until the server says, the invite-only line. */
  const [open, setOpen] = useState(false);
  /** Two-step sign-in: the password was right and the code is asked for; the password is sent again with it. */
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState('');

  const [notPassword, setNotPassword] = useState(false);

  useOnce(() => { void api.signUpOpen().then((result) => { if (result.ok && result.data.open) setOpen(true); }); });
  // The code step is drawn, or its code is refused: the code field takes the focus.
  useLayoutEffect(() => { if (asking) document.getElementById('code')?.focus(); }, [asking, error]);

  async function onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    // A password manager may hold the recovery key beside the password: it must not reach the server.
    if (limits().encryption && parseRecoveryKey(password) !== null) { setNotPassword(true); return; }
    if (!start()) return;
    setError(null); setNotPassword(false);
    const result = asking ? await api.signIn(gomId, password, code) : await api.signIn(gomId, password);
    // The backup code was used: the one that replaces it is shown in Settings, before anywhere else.
    if (result.ok && result.data?.backupCode) { keepBackupCode(result.data.backupCode); go('/settings/account'); return; }
    if (result.ok) { go(safeNext(next)); return; }
    stop();
    if (result.error === 'code_required') { setAsking(true); setError(null); return; }
    if (asking) setCode('');
    setError(result);
  }

  // Each step has its own key: Preact then draws the other step's page new, so nothing typed or focused on one step stays on the other.
  if (asking) return (
    <div key="code" class="page door">
      <Gate /><Brand />
      <h1 class="center">{say.account.twoStepTitle}</h1>
      <form onSubmit={onSubmit} data-code-step="">
        <ErrorBox failure={error} />
        <p class="lead">{say.account.twoStepAsk}</p>
        <CodeField value={code} onInput={setCode} />
        <button class="btn" type="submit" disabled={busy}>{say.account.next}</button>
        <button class="btn secondary" type="button" data-code-back="" onClick={() => { setAsking(false); setCode(''); setPassword(''); setError(null); }}>{say.account.back}</button>
      </form>
      <p class="foot">{say.account.twoStepLost}</p>
      <div class="door-foot"><LanguageChoice /></div>
    </div>
  );

  return (
    <div key="id" class="page door">
      <Gate /><Brand />
      <h1 class="center">{say.account.signIn}</h1>
      <form onSubmit={onSubmit}>
        {notPassword ? <div class="alert" role="alert"><div>{say.keys.notPassword}</div></div> : null}
        <ErrorBox failure={error} />
        <IdField value={gomId} enterkeyhint="next" onInput={setGomId} />
        <PasswordField label={say.account.password} autocomplete="current-password" value={password} shown={shown}
          aside={<button class="linkish" type="button" data-forgot="" aria-expanded={forgot ? 'true' : 'false'} onClick={() => setForgot(!forgot)}>{say.account.forgot}</button>}
          hint={forgot ? say.account.forgotNote : undefined}
          onInput={setPassword} onToggle={() => setShown(!shown)} />
        <button class="btn" type="submit" disabled={busy}>{say.account.signIn}</button>
      </form>
      <div class="door-foot">
        <LanguageChoice />
        {open
          ? <><div class="rule" data-sign-in-foot=""><span>{say.account.noAccount}</span></div>
            <a class="btn secondary" href="/sign-up" data-ask-to-join="">{say.account.askToJoin}</a></>
          : <p class="foot" data-sign-in-foot="">{say.account.invitedOnly}</p>}
        <p class="legal"><a href="/help" data-help-link="">{say.help.link}</a><span aria-hidden="true">·</span><a href="/privacy" data-policy-link="">{say.account.policy}</a><span aria-hidden="true">·</span><a href="/terms" data-terms-page="">{say.terms.link}</a></p>
      </div>
    </div>
  );
}
