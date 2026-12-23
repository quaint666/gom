/**
 * Before the chats, where encryption is switched on (docs/encryption.md §6): a member without keys saves a recovery key, a device
 * without them asks for it, and only then does the chat page load. Off, nothing here runs.
 */
import { render } from 'preact';
import { useState } from 'preact/hooks';
import type { Api, Failure, User } from './api.js';
import type * as Keys from './keys/index.js';
import type { KeyStore } from './keys/store.js';
import { say } from './say.js';
import { useBusy, useOnce } from './view/hooks.js';
import { mountView } from './view/mount.js';
import { NewRecoveryKey } from './view/recovery.js';
import { Brand, ErrorBox, Gate } from './view/ui.js';

/** Given to the pages only where encryption is on: this browser's keys, and keys.js, fetched when first needed. */
export interface Encryption {
  store: KeyStore;
  load(): Promise<Omit<typeof Keys, 'createKeyStore'>>;
  inApp: boolean;
}

export function gateChats(root: HTMLElement, encryption: Encryption | undefined, api: Api, go: (path: string) => void, mountChats: (el: HTMLElement) => void): void {
  if (encryption === undefined) { mountChats(root); return; }
  const open = () => { render(null, root); mountChats(root); };
  mountView(root, <KeyGate encryption={encryption} api={api} go={go} done={open} />);
}

type State =
  | { kind: 'loading' }
  | { kind: 'failed'; failure: Failure | null }
  | { kind: 'unavailable' }
  | { kind: 'setup'; next: Keys.NewKey<[]> }
  | { kind: 'enter' }
  /** Starting over: the password first; once there is a key to save, `password` holds it for the send. */
  | { kind: 'over'; next: Keys.NewKey<[password: string]> | null; password: string | null };

function KeyGate({ encryption, api, go, done }: { encryption: Encryption; api: Api; go: (path: string) => void; done: () => void }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [who, setWho] = useState<User | null>(null);
  const [typed, setTyped] = useState('');
  const [wrong, setWrong] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const action = useBusy();

  const deps = () => ({ api, store: encryption.store });

  async function check(): Promise<void> {
    setState({ kind: 'loading' });
    setError(null);
    const me = await api.me();
    if (!me.ok) {
      if (me.error === 'unauthorized') { go(`/sign-in?next=${encodeURIComponent(location.pathname)}`); return; }
      setState({ kind: 'failed', failure: me });
      return;
    }
    // Someone still waiting to be let in gets the chat page's own waiting screen.
    if ((me.data.standing ?? 'member') !== 'member') { done(); return; }
    setWho(me.data);
    let keys;
    try { keys = await encryption.load(); } catch { setState({ kind: 'failed', failure: null }); return; }
    const found = await keys.keyState(deps(), me.data.id);
    if (found === 'ready') done();
    else if (found === 'setup') setState({ kind: 'setup', next: keys.beginSetup(deps(), me.data.id) });
    else if (found === 'enter') setState({ kind: 'enter' });
    else if (found === 'unavailable') setState({ kind: 'unavailable' });
    else setState({ kind: 'failed', failure: found });
  }
  useOnce(() => void check());

  async function finishSetup(next: Keys.NewKey<[]>): Promise<void> {
    if (!action.start()) return;
    setError(null);
    const sent = await next.finish();
    action.stop();
    if (sent.ok) done();
    // Another device got there first: ask for its recovery key.
    else if (sent.error === 'keys_exist' || sent.error === 'device_removed') await check();
    else setError(sent);
  }

  async function enter(event: Event): Promise<void> {
    event.preventDefault();
    if (!action.start()) return;
    setError(null); setWrong(false);
    const keys = await encryption.load();
    const result = await keys.restore(deps(), who!.id, typed);
    action.stop();
    if (result === 'done') done();
    else if (result === 'wrong') setWrong(true);
    else setError(result);
  }

  async function beginOver(event: Event): Promise<void> {
    event.preventDefault();
    if (state.kind !== 'over' || typed === '') return;
    const keys = await encryption.load();
    setError(null);
    setState({ kind: 'over', next: state.next ?? keys.beginStartOver(deps(), who!.id), password: typed });
  }

  async function finishOver(next: Keys.NewKey<[password: string]>, password: string): Promise<void> {
    if (!action.start()) return;
    setError(null);
    const sent = await next.finish(password);
    action.stop();
    if (sent.ok) { done(); return; }
    setError(sent);
    // A wrong password goes back to where it is typed, and the same new key is kept for the next try.
    if (sent.error === 'wrong_password' || sent.error === 'too_many_attempts') { setTyped(''); setState({ kind: 'over', next, password: null }); }
  }

  async function signOut(): Promise<void> {
    if (!action.start()) return;
    const result = await api.signOut();
    action.stop();
    if (!result.ok && result.error !== 'unauthorized') { setError(result); return; }
    if (who !== null) await encryption.store.wipe(who.id).catch(() => undefined);
    go('/sign-in');
  }

  const leave = <p class="foot"><a href="/sign-in" data-signout="" onClick={(e) => { e.preventDefault(); void signOut(); }}>{say.common.signOut}</a></p>;

  return (
    <div class="page door" data-keys={state.kind}>
      <Gate /><Brand />
      {state.kind === 'loading' ? <p class="hint" role="status">{say.common.loading}</p>
      : state.kind === 'failed' ? <>
        {state.failure === null ? <div class="alert" role="alert"><div>{say.keys.loadFailed}</div></div> : <ErrorBox failure={state.failure} />}
        <button class="btn" type="button" data-retry="" onClick={() => void check()}>{say.common.retry}</button>{leave}</>
      : state.kind === 'unavailable' ? <><div class="alert" role="alert"><div>{say.keys.unavailable}</div></div>{leave}</>
      : state.kind === 'setup' ? <>
        <NewRecoveryKey gomId={who!.gomId} recoveryKey={state.next.recoveryKey} inApp={encryption.inApp} busy={action.busy} failure={error} onSaved={() => void finishSetup(state.next)} />{leave}</>
      : state.kind === 'enter' ? <>
        <div><h1>{say.keys.enterTitle}</h1><p class="lead">{say.keys.enterNote}</p></div>
        {wrong ? <div class="alert" role="alert"><div>{say.keys.enterWrong}</div></div> : null}
        <ErrorBox failure={error} />
        <form class="card" data-enter="" onSubmit={(e) => void enter(e)}>
          <div class="field"><label for="recovery-key">{say.keys.recoveryKey}</label>
            <div class="input"><input id="recovery-key" type="password" autocomplete="current-password" autocapitalize="characters" spellcheck={false} value={typed} onInput={(e) => setTyped(e.currentTarget.value)} /></div>
            <p class="hint">{say.keys.enterHint}</p></div>
          <button class="btn" type="submit" disabled={action.busy}>{say.keys.open}</button>
        </form>
        <button class="btn secondary" type="button" data-lost="" onClick={() => { setTyped(''); setError(null); setWrong(false); setState({ kind: 'over', next: null, password: null }); }}>{say.keys.lost}</button>{leave}</>
      : state.next !== null && state.password !== null ? <>
        <NewRecoveryKey gomId={who!.gomId} recoveryKey={state.next.recoveryKey} inApp={encryption.inApp} busy={action.busy} failure={error} onSaved={() => void finishOver(state.next!, state.password!)} />{leave}</>
      : <>
        <div><h1>{say.keys.overTitle}</h1><p class="lead">{say.keys.overNote}</p></div>
        <ErrorBox failure={error} />
        <form class="card" data-over="" onSubmit={(e) => void beginOver(e)}>
          <div class="field"><label for="password">{say.keys.password}</label>
            <div class="input"><input id="password" type="password" autocomplete="current-password" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} /></div></div>
          <button class="btn danger" type="submit">{say.keys.makeNew}</button>
        </form>
        <button class="btn secondary" type="button" onClick={() => { setTyped(''); setError(null); setState({ kind: 'enter' }); }}>{say.common.back}</button></>}
    </div>
  );
}
