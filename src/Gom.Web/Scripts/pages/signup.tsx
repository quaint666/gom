import { useState } from 'preact/hooks';
import type { Api, Failure } from '../api.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { AcceptTicks } from '../view/accept.js';
import { passwordHint } from '../text.js';
import { useBusy, useOnce } from '../view/hooks.js';
import { mountView } from '../view/mount.js';
import { Brand, ErrorBox, Gate, IdField, LanguageChoice, PasswordField } from '../view/ui.js';

type State = 'loading' | 'closed' | 'form';

/** Asking to join, when the owner allows it: the join form plus who you are; then the waiting screen at "/". */
export function mountSignUp(root: HTMLElement, api: Api, go: (path: string) => void): void {
  mountView(root, <SignUp api={api} go={go} />);
}

function SignUp({ api, go }: { api: Api; go: (path: string) => void }) {
  const [state, setState] = useState<State>('loading');
  const [displayName, setDisplayName] = useState('');
  const [gomId, setGomId] = useState('');
  const [password, setPassword] = useState('');
  const [note, setNote] = useState('');
  const [shown, setShown] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptTransfer, setAcceptTransfer] = useState(false);
  const { busy, start, stop } = useBusy();
  const [error, setError] = useState<Failure | null>(null);

  useOnce(() => { void api.signUpOpen().then((result) => { setState(result.ok && result.data.open ? 'form' : 'closed'); }); });

  async function onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    setError(null);
    const result = await api.signUp({ gomId, password, displayName, note, acceptTerms, acceptTransfer, termsVersion: limits().termsVersion });
    if (result.ok) { go('/'); return; }
    stop();
    if (result.error === 'sign_up_closed') setState('closed'); else setError(result);
  }

  if (state === 'loading') return <div class="page"><Gate /><Brand /></div>;
  if (state === 'closed') return (
    <div class="page door center" data-sign-up-closed="">
      <Gate /><Brand />
      <h1>{say.signUp.closed}</h1>
      <p class="lead">{say.signUp.closedNote}</p>
      <a class="btn secondary" href="/sign-in">{say.account.signIn}</a>
      <div class="door-foot"><LanguageChoice /></div>
    </div>
  );
  return (
    <div class="page door">
      <Gate /><Brand />
      <div><h1>{say.signUp.title}</h1><p class="lead">{say.signUp.lead}</p></div>
      <form onSubmit={onSubmit} data-sign-up="">
        <ErrorBox failure={error} />
        <div class="field">
          <label for="display-name">{say.account.displayName}</label>
          <div class="input"><input id="display-name" name="displayName" type="text" autocomplete="nickname" enterkeyhint="next"
            maxlength={limits().nameChars} value={displayName} onInput={(e) => setDisplayName(e.currentTarget.value)} /></div>
          <p class="hint">{say.account.displayNameNote}</p>
        </div>
        <IdField value={gomId} enterkeyhint="next" onInput={setGomId} hint={say.account.gomIdHint(limits().gomIdMin, limits().gomIdMax)} />
        <PasswordField label={say.account.password} autocomplete="new-password" value={password} shown={shown} hint={passwordHint()}
          onInput={setPassword} onToggle={() => setShown(!shown)} />
        <div class="field">
          <label for="note">{say.signUp.note}</label>
          <div class="input"><textarea id="note" name="note" rows={2} required maxlength={limits().noteChars}
            value={note} onInput={(e) => setNote(e.currentTarget.value)} /></div>
          <p class="hint">{say.signUp.noteHint}</p>
        </div>
        <AcceptTicks terms={acceptTerms} transfer={acceptTransfer} setTerms={setAcceptTerms} setTransfer={setAcceptTransfer} />
        <button class="btn" type="submit" disabled={busy}>{say.signUp.send}</button>
      </form>
      <div class="door-foot">
        <LanguageChoice />
        <p class="foot">{say.account.haveAccount} <a href="/sign-in">{say.account.signIn}</a></p>
        <p class="legal"><a href="/help" data-help-link="">{say.help.link}</a><span aria-hidden="true">·</span><a href="/privacy" data-policy-link="">{say.account.policy}</a><a href="/terms" data-terms-page="">{say.terms.link}</a></p>
      </div>
    </div>
  );
}
