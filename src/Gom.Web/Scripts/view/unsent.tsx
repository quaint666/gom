import { useLayoutEffect, useRef } from 'preact/hooks';
import { say } from '../say.js';

/** Before signing out with messages still unsent: how many will be lost, and whether to go on (ACC-27). */
export function UnsentAsk({ count, busy, onYes, onNo }: { count: number; busy?: boolean; onYes: () => void; onNo: () => void }) {
  const group = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  // It takes the place of the button at the foot of a long page: both answers must be on screen, with the harmless one in hand.
  useLayoutEffect(() => {
    cancel.current?.focus({ preventScroll: true });
    group.current?.scrollIntoView?.({ block: 'center' });
  }, []);
  return (
    <div class="unsent-ask" role="group" data-unsent-ask="" ref={group}>
      <p>{say.common.unsentLost(count)}</p>
      <button class="btn danger" type="button" data-unsent-yes="" disabled={busy} onClick={onYes}>{say.common.signOut}</button>
      <button class="btn secondary" type="button" data-unsent-cancel="" ref={cancel} onClick={onNo}>{say.common.cancel}</button>
    </div>
  );
}
