/**
 * Settings › Mã hóa: give another device the keys (docs/encryption.md §5). A phone or tablet scans the code a new device shows; a
 * computer shows a code for one to scan (E2E-120). Either way nothing is sent until the person confirms. The only way to the camera
 * is the button here: no address or code from outside starts it.
 */
import { useState } from 'preact/hooks';
import type { Failure, User } from '../api.js';
import { isComputer } from '../computer.js';
import type * as Link from '../link/index.js';
import { parseLinkCode } from '../link/code.js';
import type { Offer } from '../link/send.js';
import { say } from '../say.js';
import { errorText } from '../text.js';
import { Scanner } from '../view/scanner.js';
import { ShowToScan } from '../view/showtoscan.js';
import { useSettings } from './context.js';

type State =
  | { kind: 'idle'; said?: string; alert?: boolean }
  | { kind: 'scanning' }
  | { kind: 'showing' }
  | { kind: 'confirm'; offer: Offer };

export function LinkDevice({ u }: { u: User }) {
  const { api, encryption, busy, start, stop } = useSettings();
  const [computer] = useState(isComputer);
  const [state, setState] = useState<State>({ kind: 'idle' });

  const idle = () => setState({ kind: 'idle' });
  const refused = (alert: string) => setState({ kind: 'idle', said: alert, alert: true });
  const failed = (failure: Failure) => refused(errorText(failure));

  if (encryption === undefined) return null;

  async function found(link: typeof Link, code: string): Promise<void> {
    const offer = await link.offerKeys({ api, store: encryption!.store }, u.id, code);
    if (offer === null) return;
    // Cancelled while the server was asked: what the code wanted is not put on screen.
    setState((now) => {
      if (now.kind !== 'scanning') return now;
      if (offer === 'gone') return { kind: 'idle', said: say.errors.linkGone, alert: true };
      return 'send' in offer ? { kind: 'confirm', offer } : { kind: 'idle', said: errorText(offer), alert: true };
    });
  }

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
      else if (sent === 'gone') refused(computer ? say.link.expired : say.errors.linkGone);
      else if (sent === 'no_keys') refused(say.keys.noneOnDevice);
      else failed(sent);
    } catch { refused(say.keys.unavailable); } finally { stop(); }
  }

  return (
    <>
      <h2 class="section">{say.link.add}</h2>
      <div class="card" data-link-device="">
        {state.kind === 'idle' ? <>
          <p class="hint">{computer ? say.link.addNoteComputer : say.link.addNote}</p>
          {state.said === undefined ? null : state.alert === true
            ? <div class="alert" role="alert"><div>{state.said}</div></div>
            : <p class="hint" role="status">{state.said}</p>}
          {computer
            ? <button class="btn secondary" type="button" data-show="" onClick={() => setState({ kind: 'showing' })}>{say.link.show}</button>
            : <button class="btn secondary" type="button" data-scan="" onClick={begin}>{say.link.scan}</button>}
        </> : state.kind === 'scanning' ? <Scanner encryption={encryption} wanted={(_, code) => parseLinkCode(code) !== null}
          found={(link, code) => void found(link, code)} noCamera={() => refused(say.link.noCamera)} loadFailed={() => refused(say.keys.loadFailed)} cancel={idle} />
        : state.kind === 'showing' ? <ShowToScan encryption={encryption} api={api} userId={u.id} cancel={idle}
          asked={(offer) => setState({ kind: 'confirm', offer })} ended={(said) => typeof said === 'string' ? refused(said) : failed(said)} />
        : <>
          <h3>{say.link.confirmTitle(state.offer.device)}</h3>
          <div class="alert" role="alert"><div>{computer ? say.link.warningShown : say.link.warning}</div></div>
          <button class="btn" type="button" data-send-keys="" disabled={busy} onClick={() => void send(state.offer)}>{say.link.send}</button>
          <button class="btn secondary" type="button" data-scan-cancel="" disabled={busy} onClick={idle}>{say.common.cancel}</button>
        </>}
      </div>
    </>
  );
}
