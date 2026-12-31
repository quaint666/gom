/**
 * Before the chats, where encryption is switched on (docs/encryption.md §6): a member without keys saves a recovery key, a device
 * without them asks for it, and only then does the chat page load. Off, nothing here runs.
 */
import { render } from 'preact';
import { useState } from 'preact/hooks';
import type { Api, Failure, User } from './api.js';
import type * as Keys from './keys/index.js';
import type * as Link from './link/index.js';
import type { Replacement } from './e2e/replace.js';
import { isComputer } from './computer.js';
import { isRecoveryKeyAsWritten } from './keys/recovery.js';
import type { KeyStore } from './keys/store.js';
import { say } from './say.js';
import { forgetTyped, unsentCount } from './typed.js';
import { UnsentAsk } from './view/unsent.js';
import { useBusy, useOnce } from './view/hooks.js';
import { mountView } from './view/mount.js';
import { ShowCode } from './view/linkshow.js';
import { ScanForKeys } from './view/scanforkeys.js';
import { NewRecoveryKey } from './view/recovery.js';
import { Brand, ErrorBox, Gate } from './view/ui.js';

/** Given to the pages only where encryption is on: this browser's keys, and keys.js, fetched when first needed. */
export interface Encryption {
  store: KeyStore;
  load(): Promise<Omit<typeof Keys, 'createKeyStore'>>;
  /** New keys for a lost or stolen device, made from this browser's (e2e.js, fetched then). */
  replace(userId: string): Promise<Replacement | Failure>;
  /** link.js, fetched when a code is to be shown or scanned. */
  loadLink(): Promise<typeof Link>;
  inApp: boolean;
  /** False in an app too old to give the page its camera; left out: it can. */
  canScan?: () => boolean;
  showing?: ((on: boolean) => void) | undefined;
  /** Loads Chats anew, so the question about the keys is asked again. */
  open(): void;
}

/** Set while a person has put the question about the recovery key off (E2E-23). */
const later = (userId: string) => `gom-keys-later:${userId}`;
const putOff = (userId: string): boolean => { try { return localStorage.getItem(later(userId)) !== null; } catch { return false; } };
const keepPutOff = (userId: string, on: boolean): void => {
  try { if (on) localStorage.setItem(later(userId), '1'); else localStorage.removeItem(later(userId)); } catch { /* then it is asked again */ }
};

/** Back to the question, from the bar in Chats or from Settings. */
export function askForKeys(encryption: Encryption, userId: string): void {
  keepPutOff(userId, false);
  encryption.open();
}

/** Signing out: this person's keys go, and the next sign-in asks afresh. */
export async function forgetKeys(encryption: Encryption, userId: string): Promise<void> {
  keepPutOff(userId, false);
  await encryption.store.wipe(userId).catch(() => undefined);
}

/** `mountChats` is given `keysMissing` while the person has put the question off: what the bar in Chats does. */
export function gateChats(root: HTMLElement, encryption: Encryption | undefined, api: Api, go: (path: string) => void, mountChats: (el: HTMLElement, keysMissing?: () => void) => void): void {
  if (encryption === undefined) { mountChats(root); return; }
  const open = (keysMissing?: () => void) => { render(null, root); mountChats(root, keysMissing); };
  mountView(root, <KeyGate encryption={encryption} api={api} go={go} done={open} />);
}

type State =
  | { kind: 'loading' }
  | { kind: 'failed'; failure: Failure | null }
  | { kind: 'unavailable' }
  | { kind: 'setup'; next: Keys.NewKey<[]> }
  | { kind: 'enter' }
  /** Showing the code a device with the keys scans (docs/encryption.md §5). */
  | { kind: 'show' }
  /** A phone or tablet scanning the code a computer with the keys shows. */
  | { kind: 'scan' }
  /** A key the person saved was not taken: said until they acknowledge it (E2E-24). */
  | { kind: 'unused' }
  /** Starting over: the password first; once there is a key to save, `password` holds it for the send. */
  | { kind: 'over'; next: Keys.NewKey<[password: string]> | null; password: string | null };

function KeyGate({ encryption, api, go, done }: { encryption: Encryption; api: Api; go: (path: string) => void; done: (keysMissing?: () => void) => void }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [who, setWho] = useState<User | null>(null);
  const [computer] = useState(isComputer);
  const [typed, setTyped] = useState('');
  const [wrong, setWrong] = useState(false);
  const [notPassword, setNotPassword] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const action = useBusy();

  const deps = () => ({ api, store: encryption.store });

  async function check(): Promise<void> {
    setState({ kind: 'loading' });
    setError(null);
    // The keys' code is fetched while the question is out, not after its answer.
    const loading = encryption.load();
    loading.catch(() => undefined);
    const me = await api.me(true);
    if (!me.ok) {
      if (me.error === 'unauthorized') { go(`/sign-in?next=${encodeURIComponent(location.pathname)}`); return; }
      setState({ kind: 'failed', failure: me });
      return;
    }
    // Someone still waiting to be let in gets the chat page's own waiting screen.
    if ((me.data.standing ?? 'member') !== 'member') { done(); return; }
    setWho(me.data);
    const kept = await encryption.store.load(me.data.id).catch(() => null);
    // Keys that are whole here draw the chats now; the server's answer about them is met behind the chats (E2E-124).
    if (kept !== null && kept.aside !== true && kept.pending === undefined && kept.next === undefined) {
      done();
      void confirmHeld(me.data.id, loading);
      return;
    }
    let keys;
    try { keys = await loading; } catch { setState({ kind: 'failed', failure: null }); return; }
    const found = await keys.keyState(deps(), me.data.id);
    if (found === 'ready') { keepPutOff(me.data.id, false); done(); }
    else if (found === 'setup') setState({ kind: 'setup', next: keys.beginSetup(deps(), me.data.id) });
    else if (found === 'enter' && putOff(me.data.id)) goOnWithout(me.data.id);
    else if (found === 'enter') setState({ kind: 'enter' });
    else if (found === 'unused') setState({ kind: 'unused' });
    else if (found === 'unavailable') setState({ kind: 'unavailable' });
    else setState({ kind: 'failed', failure: found });
  }
  useOnce(() => void check());

  /** Behind chats already drawn: Chats is loaded anew only where the server's answer does not bear them out. */
  async function confirmHeld(userId: string, loading: ReturnType<Encryption['load']>): Promise<void> {
    const keys = await loading.catch(() => null);
    if (keys === null) return;
    // A device this sign-in had to add could not use its keys until now: the chats drawn before are loaded again.
    let added = false;
    const found = await keys.keyState({ store: encryption.store, api: { ...api, joinDevice: (id, body) => { added = true; return api.joinDevice(id, body); } } }, userId);
    // No answer, or a browser that would not say: the chats stay as they are.
    if (typeof found !== 'string' || found === 'unavailable') return;
    if (found === 'ready') keepPutOff(userId, false);
    if (found !== 'ready' || added) encryption.open();
  }

  /** Into Chats without the keys, with the way back to the question. */
  function goOnWithout(userId: string): void {
    keepPutOff(userId, true);
    done(() => askForKeys(encryption, userId));
  }

  /** One act at a time; what the browser throws (storage full or refused) is said, and the button comes back. */
  async function act(run: () => Promise<void>): Promise<void> {
    if (!action.start()) return;
    setError(null); setWrong(false); setNotPassword(false);
    try { await run(); } catch { setState({ kind: 'unavailable' }); } finally { action.stop(); }
  }

  const finishSetup = (next: Keys.NewKey<[]>) => act(async () => {
    const sent = await next.finish();
    if (sent.ok) done();
    // Another device or tab got there first: the key just saved opens nothing.
    else if (sent.error === 'keys_exist' || sent.error === 'device_removed') setState({ kind: 'unused' });
    else setError(sent);
  });

  function enter(event: Event): void {
    event.preventDefault();
    void act(async () => {
      const result = await (await encryption.load()).restore(deps(), who!.id, typed);
      if (result === 'done') done();
      else if (result === 'wrong') setWrong(true);
      else setError(result);
    });
  }

  const acknowledge = () => act(async () => {
    await (await encryption.load()).discard(deps(), who!.id);
    await check();
  });

  /** The keys to be replaced are the ones held now: the key made here replaces those, and none set up after. */
  const lost = () => act(async () => {
    const next = await (await encryption.load()).beginStartOver(deps(), who!.id);
    if (!('finish' in next)) { setError(next); return; }
    setTyped('');
    setState({ kind: 'over', next, password: null });
  });

  function beginOver(event: Event): void {
    event.preventDefault();
    if (state.kind !== 'over' || state.next === null || typed === '') return;
    // Said before a new key is shown, not after it is saved: nothing is sent until then.
    setError(null); setNotPassword(isRecoveryKeyAsWritten(typed));
    if (!isRecoveryKeyAsWritten(typed)) setState({ kind: 'over', next: state.next, password: typed });
  }

  const finishOver = (next: Keys.NewKey<[password: string]>, password: string) => act(async () => {
    const sent = await next.finish(password);
    if (sent.ok) { done(); return; }
    if (sent.error === 'keys_changed') { setState({ kind: 'unused' }); return; }
    setError(sent);
    // A wrong password goes back to where it is typed, and the same new key is kept for the next try.
    if (sent.error === 'wrong_password' || sent.error === 'too_many_attempts') { setTyped(''); setState({ kind: 'over', next, password: null }); }
  });

  /** How many unsent messages signing out would lose, while the person is asked. */
  const [losing, setLosing] = useState(0);

  function askSignOut(): void {
    const count = who === null ? 0 : unsentCount(who.gomId);
    if (count > 0) setLosing(count); else void signOut();
  }

  async function signOut(): Promise<void> {
    if (!action.start()) return;
    const result = await api.signOut();
    action.stop();
    if (!result.ok && result.error !== 'unauthorized') { setError(result); return; }
    if (who !== null) { forgetTyped(who.gomId); await forgetKeys(encryption, who.id); }
    go('/sign-in');
  }

  const leave = losing > 0 ? <UnsentAsk count={losing} busy={action.busy} onYes={() => void signOut()} onNo={() => setLosing(0)} />
    : <p class="foot"><a href="/sign-in" data-signout="" onClick={(e) => { e.preventDefault(); askSignOut(); }}>{say.common.signOut}</a></p>;

  return (
    <div class="page door" data-keys={state.kind}>
      <Gate /><Brand />
      {state.kind === 'loading' ? <p class="hint" role="status">{say.common.loading}</p>
      : state.kind === 'failed' ? <>
        {state.failure === null ? <div class="alert" role="alert"><div>{say.keys.loadFailed}</div></div> : <ErrorBox failure={state.failure} />}
        <button class="btn" type="button" data-retry="" onClick={() => void check()}>{say.common.retry}</button>{leave}</>
      : state.kind === 'unavailable' ? <><div class="alert" role="alert"><div>{say.keys.unavailable}</div></div>{leave}</>
      : state.kind === 'show' ? <>
        <ShowCode encryption={encryption} api={api} userId={who!.id} done={() => { keepPutOff(who!.id, false); done(); }} />
        <button class="btn secondary" type="button" data-show-back="" onClick={() => setState({ kind: 'enter' })}>{say.common.back}</button>{leave}</>
      : state.kind === 'scan' ? <>
        <ScanForKeys encryption={encryption} api={api} userId={who!.id} done={() => { keepPutOff(who!.id, false); done(); }} cancel={() => setState({ kind: 'enter' })} />{leave}</>
      : state.kind === 'unused' ? <>
        <div class="alert" role="alert"><div>{say.keys.unused}</div></div>
        <button class="btn" type="button" data-understood="" disabled={action.busy} onClick={() => void acknowledge()}>{say.keys.understood}</button>{leave}</>
      : state.kind === 'setup' ? <>
        <NewRecoveryKey gomId={who!.gomId} recoveryKey={state.next.recoveryKey} made={state.next.made} inApp={encryption.inApp} showing={encryption.showing} busy={action.busy} failure={error} onSaved={() => void finishSetup(state.next)} />{leave}</>
      : state.kind === 'enter' ? <>
        <div><h1>{say.keys.enterTitle}</h1><p class="lead">{say.keys.enterNote}</p></div>
        {wrong ? <div class="alert" role="alert"><div>{say.keys.enterWrong}</div></div> : null}
        <ErrorBox failure={error} />
        <form class="card" data-enter="" onSubmit={enter}>
          <input type="text" autocomplete="username" value={say.keys.managerName(who!.gomId)} readOnly hidden />
          <div class="field"><label for="recovery-key">{say.keys.recoveryKey}</label>
            <div class="input"><input id="recovery-key" type="password" autocomplete="current-password" autocapitalize="characters" spellcheck={false} value={typed} onInput={(e) => setTyped(e.currentTarget.value)} /></div>
            <p class="hint">{say.keys.enterHint}</p></div>
          <button class="btn" type="submit" disabled={action.busy}>{say.keys.open}</button>
        </form>
        {computer ? null : <button class="btn secondary" type="button" data-scan-code="" onClick={() => { setError(null); setState({ kind: 'scan' }); }}>{say.link.scanComputer}</button>}
        <button class="btn secondary" type="button" data-from-device="" onClick={() => { setError(null); setState({ kind: 'show' }); }}>{say.link.get}</button>
        <button class="btn secondary" type="button" data-later="" onClick={() => goOnWithout(who!.id)}>{say.keys.later}</button>
        <button class="btn secondary" type="button" data-lost="" onClick={() => void lost()}>{say.keys.lost}</button>{leave}</>
      : state.next !== null && state.password !== null ? <>
        <NewRecoveryKey gomId={who!.gomId} recoveryKey={state.next.recoveryKey} made={state.next.made} inApp={encryption.inApp} showing={encryption.showing} busy={action.busy} failure={error} onSaved={() => void finishOver(state.next!, state.password!)} />{leave}</>
      : <>
        <div><h1>{say.keys.overTitle}</h1><p class="lead">{say.keys.overNote}</p></div>
        <p class="lead">{say.keys.overElsewhere}</p>
        {notPassword ? <div class="alert" role="alert"><div>{say.keys.notPassword}</div></div> : null}
        <ErrorBox failure={error} />
        <form class="card" data-over="" onSubmit={beginOver}>
          <input type="text" autocomplete="username" value={who!.gomId} readOnly hidden />
          <div class="field"><label for="password">{say.keys.password}</label>
            <div class="input"><input id="password" type="password" autocomplete="current-password" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} /></div></div>
          <button class="btn danger" type="submit">{say.keys.makeNew}</button>
        </form>
        <button class="btn secondary" type="button" onClick={() => { setTyped(''); setError(null); setState({ kind: 'enter' }); }}>{say.common.back}</button></>}
    </div>
  );
}
