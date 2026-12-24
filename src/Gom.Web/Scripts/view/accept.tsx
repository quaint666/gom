import { say } from '../say.js';

/** The two ticks asked at joining and of those already here: the terms (with the age), and data leaving Vietnam. */
export function AcceptTicks({ terms, transfer, setTerms, setTransfer }: { terms: boolean; transfer: boolean; setTerms: (on: boolean) => void; setTransfer: (on: boolean) => void }) {
  return (
    <div class="ticks">
      <label class="tick-row"><input type="checkbox" name="acceptTerms" required checked={terms} onChange={(e) => setTerms(e.currentTarget.checked)} /><span>{say.terms.agree}</span></label>
      <p class="hint"><a href="/terms" target="_blank" rel="noopener" data-terms-link="">{say.terms.read}</a></p>
      <label class="tick-row"><input type="checkbox" name="acceptTransfer" required checked={transfer} onChange={(e) => setTransfer(e.currentTarget.checked)} /><span>{say.terms.transfer}</span></label>
    </div>
  );
}
