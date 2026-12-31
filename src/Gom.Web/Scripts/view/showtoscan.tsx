/** A computer with the keys shows a code for a phone or tablet to scan, and waits to hear who did (docs/encryption.md §5). */
import { useEffect, useState } from 'preact/hooks';
import type { Api, Failure } from '../api.js';
import type { Encryption } from '../keys-gate.js';
import { LINK_POLL_MS } from '../link/code.js';
import type { Offer, Shown } from '../link/send.js';
import { say } from '../say.js';
import { QrCode } from './qrcode.js';
import { ErrorBox } from './ui.js';

export function ShowToScan({ encryption, api, userId, asked, ended, cancel }: {
  encryption: Encryption; api: Api; userId: string;
  asked: (offer: Offer) => void;
  /** Why there is no code any more. */
  ended: (said: string | Failure) => void;
  cancel: () => void;
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState<Failure | null>(null);

  useEffect(() => {
    let over = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const end = (said: string | Failure) => { over = true; ended(said); };
    encryption.showing?.(true);   // a reload would take the code off the screen

    async function start(): Promise<void> {
      let made: Shown | Failure;
      try { made = await (await encryption.loadLink()).beginShow({ api, store: encryption.store }, userId); }
      catch { if (!over) end(say.keys.loadFailed); return; }
      if (over) return;
      if (!('check' in made)) { end(made); return; }
      setShown(made);
      // The server says so too; this ends it where the server cannot be reached.
      timers.push(setTimeout(() => end(say.link.expired), made.seconds * 1000));
      const ask = async () => {
        let found;
        try { found = await made.check(); } catch { found = { ok: false as const, status: 0, error: 'unknown' as const }; }
        if (over) return;
        if (found === 'gone') { end(say.link.expired); return; }
        if (found === 'unmatched') { end(say.link.unmatched); return; }
        if (found !== 'waiting' && 'send' in found) { over = true; asked(found); return; }
        setError(found === 'waiting' ? null : found);
        timers.push(setTimeout(() => void ask(), LINK_POLL_MS));
      };
      timers.push(setTimeout(() => void ask(), LINK_POLL_MS));
    }
    void start();
    return () => { over = true; timers.forEach(clearTimeout); encryption.showing?.(false); };
  }, []);

  return (
    <>
      <ErrorBox failure={error} />
      {shown === null ? <p class="hint" role="status">{say.common.loading}</p> : <>
        <p class="hint">{say.link.shownNote}</p>
        <QrCode cells={shown.cells} label={say.link.codeLabel} code={shown.code} />
        <p class="hint center" role="status">{say.link.waiting}</p>
      </>}
      <button class="btn secondary" type="button" data-scan-cancel="" onClick={cancel}>{say.common.cancel}</button>
    </>
  );
}
