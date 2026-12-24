/**
 * Settings › Mã hóa: scan the code a new device shows and, once confirmed, send it the keys (docs/encryption.md §5). The only way
 * to the camera is the button here: no address or code from outside starts it.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Failure, User } from '../api.js';
import type { Offer } from '../link/send.js';
import { say } from '../say.js';
import { errorText } from '../text.js';
import { useSettings } from './context.js';

type State =
  | { kind: 'idle'; said?: string; alert?: boolean }
  | { kind: 'scanning' }
  | { kind: 'confirm'; offer: Offer };

export function LinkDevice({ u }: { u: User }) {
  const { api, encryption, busy, start, stop } = useSettings();
  const [state, setState] = useState<State>({ kind: 'idle' });
  const video = useRef<HTMLVideoElement>(null);

  const refused = (alert: string) => setState({ kind: 'idle', said: alert, alert: true });
  const failed = (failure: Failure) => refused(errorText(failure));

  useEffect(() => {
    if (state.kind !== 'scanning') return;
    let over = false;
    let close: (() => void) | undefined;
    async function found(code: string): Promise<void> {
      const link = await encryption!.loadLink();
      const offer = await link.offerKeys({ api, store: encryption!.store }, u.id, code);
      if (over || offer === null) return;
      if (offer === 'gone') refused(say.errors.linkGone);
      else if ('send' in offer) setState({ kind: 'confirm', offer });
      else failed(offer);
    }
    async function scan(): Promise<void> {
      let link;
      try { link = await encryption!.loadLink(); } catch { refused(say.keys.loadFailed); return; }
      try {
        const opened = await link.openScanner(video.current!, (code) => void found(code), () => setState({ kind: 'idle' }));
        if (over) opened(); else close = opened;
      } catch {
        if (!over) refused(say.link.noCamera);
      }
    }
    void scan();
    return () => { over = true; close?.(); };
  }, [state.kind]);

  if (encryption === undefined) return null;

  function begin(): void {
    // An app from before this could not give the page its camera.
    if (encryption!.canScan?.() === false) refused(say.link.update);
    else setState({ kind: 'scanning' });
  }

  async function send(offer: Offer): Promise<void> {
    if (!start()) return;
    try {
      const sent = await offer.send();
      if (sent === 'sent') setState({ kind: 'idle', said: say.link.sent(offer.device) });
      else if (sent === 'gone') refused(say.errors.linkGone);
      else if (sent === 'no_keys') refused(say.keys.noneOnDevice);
      else failed(sent);
    } catch { refused(say.keys.unavailable); } finally { stop(); }
  }

  return (
    <>
      <h2 class="section">{say.link.add}</h2>
      <div class="card" data-link-device="">
        {state.kind === 'idle' ? <>
          <p class="hint">{say.link.addNote}</p>
          {state.said === undefined ? null : state.alert === true
            ? <div class="alert" role="alert"><div>{state.said}</div></div>
            : <p class="hint" role="status">{state.said}</p>}
          <button class="btn secondary" type="button" data-scan="" onClick={begin}>{say.link.scan}</button>
        </> : state.kind === 'scanning' ? <>
          <video class="scanner" ref={video} muted playsInline aria-label={say.link.aim} />
          <p class="hint" role="status">{say.link.aim}</p>
          <button class="btn secondary" type="button" data-scan-cancel="" onClick={() => setState({ kind: 'idle' })}>{say.common.cancel}</button>
        </> : <>
          <h3>{say.link.confirmTitle(state.offer.device)}</h3>
          <div class="alert" role="alert"><div>{say.link.warning}</div></div>
          <button class="btn" type="button" data-send-keys="" disabled={busy} onClick={() => void send(state.offer)}>{say.link.send}</button>
          <button class="btn secondary" type="button" data-scan-cancel="" disabled={busy} onClick={() => setState({ kind: 'idle' })}>{say.common.cancel}</button>
        </>}
      </div>
    </>
  );
}
