import { useState } from 'preact/hooks';
import { say } from '../say.js';
import { Avatar } from '../view/ui.js';
import { useSettings } from './context.js';

/** Who may see that you read a message, and the people you blocked. */
export function PrivacyPart() {
  const { api, store, signIn } = useSettings();
  const [status, setStatus] = useState('');
  const receipts = store.receipts.value;
  const blocked = store.blocked.value;

  async function saveReceipts(enabled: boolean): Promise<void> {
    store.receipts.value = enabled; setStatus(''); store.error.value = null;
    const result = await api.setReceipts(enabled);
    if (result.ok) setStatus(say.settings.saved); else { store.receipts.value = !enabled; store.error.value = result; }
  }

  async function unblock(gomId: string): Promise<void> {
    const result = await api.unblock(gomId);
    if (!result.ok) { if (result.error === 'unauthorized') { signIn(); return; } store.error.value = result; return; }
    store.blocked.value = blocked.filter((p) => p.gomId !== gomId);
  }

  return (
    <>
      <h2 class="section">{say.settings.seen}</h2>
      <div class="card">
        <div class="pick"><input type="checkbox" id="receipts" name="receipts" checked={receipts} onChange={(e) => void saveReceipts(e.currentTarget.checked)} />
          <label for="receipts">{say.settings.receipts}</label></div>
        <p class="hint">{say.settings.receiptsNote}</p>
        <p class="hint" role="status" data-receipts-status="">{status}</p>
      </div>
      <h2 class="section">{say.settings.blocked}</h2>
      {blocked.length === 0 ? <p class="hint" data-blocked-none="">{say.settings.blockedNone}</p> : (
        <ul class="list">{blocked.map((p) => (
          <li key={p.gomId} class="li" data-blocked={p.gomId}><Avatar name={p.displayName} picture={p.avatar} />
            <div class="t"><b>{p.displayName}</b><small>@{p.gomId}</small></div>
            <button class="btn secondary small" type="button" onClick={() => void unblock(p.gomId)}>{say.friends.unblock}</button></li>
        ))}</ul>)}
      <p class="hint">{say.settings.blockedNote}</p>
    </>
  );
}
