import { useState } from 'preact/hooks';
import type { Api, Failure } from '../api.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { AcceptTicks } from '../view/accept.js';
import { passwordHint } from '../text.js';
import { useBusy, useOnce } from '../view/hooks.js';
import * as icons from '../view/icons.js';
import { mountView } from '../view/mount.js';
import { Brand, DeadLink, ErrorBox, Gate, IdField, LanguageChoice, PasswordField } from '../view/ui.js';

type State = { kind: 'loading' } | { kind: 'dead' } | { kind: 'form'; invitedBy: string };

export function mountJoin(root: HTMLElement, api: Api, go: (path: string) => void, token: string): void {
  mountView(root, <Join api={api} go={go} token={token} />);
}

function Join({ api, go, token }: { api: Api; go: (path: string) => void; token: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [displayName, setDisplayName] = useState('');
  const [gomId, setGomId] = useState('');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptTransfer, setAcceptTransfer] = useState(false);
  const { busy, start, stop } = useBusy();
  const [error, setError] = useState<Failure | null>(null);

  useOnce(() => { void api.peekInvite(token).then((result) => { setState(result.ok ? { kind: 'form', invitedBy: result.data.invitedBy } : { kind: 'dead' }); }); });

  async function onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    setError(null);
    const result = await api.join(token, { gomId, password, displayName, acceptTerms, acceptTransfer, termsVersion: limits().termsVersion });
    // A new account sees the welcome page once, with the group the invite put them in.
    if (result.ok) { go(result.data.group ? `/welcome?group=${encodeURIComponent(result.data.group)}` : '/welcome'); return; }
    stop();
    if (result.error === 'invalid_link') setState({ kind: 'dead' }); else setError(result);
  }

  if (state.kind === 'dead') return <DeadLink title={say.account.deadInvite} body={say.account.deadInviteNote} />;
  if (state.kind === 'loading') return <div class="page"><Gate /><Brand /></div>;
  return (
    <div class="page door">
      <Gate /><Brand />
      <div><h1>{say.account.invited}</h1><p class="lead">{say.account.about}</p></div>
      <div class="note">{icons.logo()}<div><b>{state.invitedBy}</b> {say.account.invitesYou}</div></div>
      <form onSubmit={onSubmit}>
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
        <AcceptTicks terms={acceptTerms} transfer={acceptTransfer} setTerms={setAcceptTerms} setTransfer={setAcceptTransfer} />
        <button class="btn" type="submit" disabled={busy}>{say.account.createAccount}</button>
      </form>
      <div class="door-foot">
        <LanguageChoice />
        <p class="foot">{say.account.haveAccount} <a href="/sign-in">{say.account.signIn}</a></p>
        <p class="legal"><a href="/help" data-help-link="">{say.help.link}</a><span aria-hidden="true">·</span><a href="/privacy" data-policy-link="">{say.account.policy}</a><a href="/terms" data-terms-page="">{say.terms.link}</a></p>
      </div>
    </div>
  );
}
