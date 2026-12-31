/** A phone or tablet without the keys scans the code a computer shows, asks for them, and waits (docs/encryption.md §5). */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Api, Failure } from '../api.js';
import type { Encryption } from '../keys-gate.js';
import { LINK_POLL_MS, parseShownCode } from '../link/code.js';
import type { Asking } from '../link/receive.js';
import { say } from '../say.js';
import { Scanner } from './scanner.js';
import { ErrorBox } from './ui.js';

type State =
  | { kind: 'scanning' }
  | { kind: 'asking' }
  | { kind: 'waiting'; asking: Asking }
  | { kind: 'ended'; said?: string };

export function ScanForKeys({ encryption, api, userId, done, cancel }: { encryption: Encryption; api: Api; userId: string; done: () => void; cancel: () => void }) {
  // An app from before this could not give the page its camera.
  const [state, setState] = useState<State>(() => encryption.canScan?.() === false ? { kind: 'ended', said: say.link.updateNew } : { kind: 'scanning' });
  const [error, setError] = useState<Failure | null>(null);
  /** False once the person has left: what is still under way then changes nothing on screen. */
  const here = useRef(true);
  useEffect(() => () => { here.current = false; }, []);

  const end = (said?: string) => setState(said === undefined ? { kind: 'ended' } : { kind: 'ended', said });

  async function found(code: string): Promise<void> {
    setState({ kind: 'asking' });
    let asking;
    try { asking = await (await encryption.loadLink()).beginAsk({ api, store: encryption.store }, userId, code); }
    catch { asking = { ok: false as const, status: 0, error: 'unknown' as const }; }
    if (!here.current || asking === null) return;
    if (asking === 'gone') end(say.errors.linkGone);
    else if ('check' in asking) setState({ kind: 'waiting', asking });
    else { setError(asking); end(); }
  }

  const asking = state.kind === 'waiting' ? state.asking : null;
  useEffect(() => {
    if (asking === null) return;
    let over = false;
    let timer: ReturnType<typeof setTimeout>;
    encryption.showing?.(true);   // a reload would lose the key the answer is sealed to
    const ask = async () => {
      let answer;
      try { answer = await asking.check(); } catch { answer = { ok: false as const, status: 0, error: 'unknown' as const }; }
      if (over) return;
      if (answer === 'done') { over = true; done(); return; }
      if (answer === 'gone') { end(say.link.expired); return; }
      if (answer === 'mismatch') { end(say.link.mismatch); return; }
      setError(answer === 'waiting' ? null : answer);
      timer = setTimeout(() => void ask(), LINK_POLL_MS);
    };
    timer = setTimeout(() => void ask(), LINK_POLL_MS);
    return () => { over = true; clearTimeout(timer); encryption.showing?.(false); };
  }, [asking]);

  const back = <button class="btn secondary" type="button" data-scan-cancel="" onClick={cancel}>{say.common.back}</button>;
  return (
    <>
      <ErrorBox failure={error} />
      {state.kind === 'scanning' ? <Scanner encryption={encryption} wanted={(_, code) => parseShownCode(code) !== null}
        found={(_, code) => void found(code)} noCamera={() => end(say.link.noCameraNew)} loadFailed={() => end(say.keys.loadFailed)} cancel={cancel} />
      : state.kind === 'asking' ? <><p class="hint" role="status">{say.common.loading}</p>{back}</>
      : state.kind === 'waiting' ? <><p class="hint center" role="status">{say.link.confirmThere}</p>{back}</>
      : <>
        {state.said === undefined ? null : <div class="alert" role="alert"><div>{state.said}</div></div>}
        {encryption.canScan?.() === false ? null : <button class="btn" type="button" data-scan-again="" onClick={() => { setError(null); setState({ kind: 'scanning' }); }}>{say.link.scanAgain}</button>}
        {back}
      </>}
    </>
  );
}
