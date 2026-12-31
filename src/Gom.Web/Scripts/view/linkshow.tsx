/** The new device's screen while it waits to be given the keys: the code, and what became of it (docs/encryption.md §5). */
import { useEffect, useState } from 'preact/hooks';
import type { Api, Failure } from '../api.js';
import { isComputer } from '../computer.js';
import type { Encryption } from '../keys-gate.js';
import { LINK_POLL_MS } from '../link/code.js';
import type { Receiving } from '../link/receive.js';
import { say } from '../say.js';
import { QrCode } from './qrcode.js';
import { ErrorBox } from './ui.js';

export { LINK_POLL_MS };

type State = { kind: 'loading' } | { kind: 'code'; link: Receiving } | { kind: 'expired' } | { kind: 'mismatch' };

export function ShowCode({ encryption, api, userId, done }: { encryption: Encryption; api: Api; userId: string; done: () => void }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [error, setError] = useState<Failure | null>(null);
  /** Goes up for each new code. */
  const [round, setRound] = useState(0);

  useEffect(() => {
    let over = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const end = (next: State) => { over = true; setState(next); };
    encryption.showing?.(true);   // a reload would take the code off the screen

    async function start(): Promise<void> {
      let link: Receiving | Failure;
      try { link = await (await encryption.loadLink()).beginReceive({ api, store: encryption.store }, userId); }
      catch { setError({ ok: false, status: 0, error: 'network' }); setState({ kind: 'expired' }); return; }
      if (over) return;
      if (!('check' in link)) { setError(link); setState({ kind: 'expired' }); return; }
      setState({ kind: 'code', link });
      // The server says so too; this ends it where the server cannot be reached.
      timers.push(setTimeout(() => end({ kind: 'expired' }), link.seconds * 1000));
      const ask = async () => {
        let found;
        try { found = await link.check(); } catch { found = { ok: false as const, status: 0, error: 'unknown' as const }; }
        if (over) return;
        if (found === 'done') { over = true; done(); return; }
        if (found === 'gone') { end({ kind: 'expired' }); return; }
        if (found === 'mismatch') { end({ kind: 'mismatch' }); return; }
        setError(found === 'waiting' ? null : found);
        timers.push(setTimeout(() => void ask(), LINK_POLL_MS));
      };
      timers.push(setTimeout(() => void ask(), LINK_POLL_MS));
    }
    void start();
    return () => { over = true; timers.forEach(clearTimeout); encryption.showing?.(false); };
  }, [round]);

  const again = () => { setError(null); setState({ kind: 'loading' }); setRound((n) => n + 1); };

  return (
    <>
      <div><h1>{say.link.showTitle}</h1><p class="lead">{say.link.showNote}</p>{isComputer() ? <p class="lead">{say.link.showComputer}</p> : null}</div>
      <ErrorBox failure={error} />
      {state.kind === 'loading' ? <p class="hint" role="status">{say.common.loading}</p>
      : state.kind === 'code' ? <><QrCode cells={state.link.cells} label={say.link.codeLabel} code={state.link.code} /><p class="hint center" role="status">{say.link.waiting}</p></>
      : <>
        <div class="alert" role="alert"><div>{state.kind === 'expired' ? say.link.expired : say.link.mismatch}</div></div>
        <button class="btn" type="button" data-new-code="" onClick={again}>{say.link.again}</button>
      </>}
    </>
  );
}
