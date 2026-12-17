import type { JoinRequest } from '../api.js';
import { say } from '../say.js';
import { formatTime } from '../ui.js';
import { Folded, GroupField } from './common.js';
import { useOwner } from './store.js';

/** A request, with all its note: Approve is the button; Refuse asks first, in the row. */
function RequestRow({ r }: { r: JoinRequest }) {
  const { store, do: d, api } = useOwner();
  return (
    <li class="li request" data-join-request={r.gomId}>
      <div class="t"><b>{r.displayName}</b><small>@{r.gomId} · {say.owner.askedAt(formatTime(r.requestedAt))}</small>
        <span class="request-note">{r.note}</span></div>
      {store.refusing.value === r.gomId ? (
        <div class="ask" role="group" data-refuse-ask=""><p>{say.owner.refuseAsk(r.displayName)}</p>
          <button class="btn small danger" type="button" data-refuse-yes="" onClick={() => { store.refusing.value = null; void d.answer(() => api.refuseJoin(r.gomId)); }}>{say.owner.refuse}</button>
          <button class="btn secondary small" type="button" data-refuse-no="" onClick={() => { store.refusing.value = null; }}>{say.common.no}</button></div>
      ) : (
        <div class="acts">
          <button class="btn small" type="button" data-approve="" onClick={() => { const into = store.approveInto.value; void d.answer(() => into === '' ? api.approveJoin(r.gomId) : api.approveJoin(r.gomId, into)); }}>{say.owner.approve}</button>
          {r.refused
            ? <button class="btn secondary small" type="button" data-delete-request="" onClick={() => void d.answer(() => api.deleteJoin(r.gomId))}>{say.owner.remove}</button>
            : <button class="btn secondary small" type="button" data-refuse="" onClick={() => { store.refusing.value = r.gomId; }}>{say.owner.refuse}</button>}
        </div>)}
    </li>
  );
}

/** Whether asking to join is open, and who asked (waiting first, then refused, folded away). */
export function RequestsPart() {
  const { store, do: d } = useOwner();
  const open = store.signUpOpen.value;
  const requests = store.requests.value;
  const waiting = requests.filter((r) => !r.refused);
  const refused = requests.filter((r) => r.refused);
  return (
    <>
      <div class="pick" data-sign-up-switch=""><input type="checkbox" id="sign-up-open" data-sign-up-open="" checked={open}
        onChange={(e) => void d.setOpen(e.currentTarget.checked)} /><label for="sign-up-open">{say.owner.openSignUp}</label></div>
      {waiting.length === 0 && !open ? null : (
        <>
          <h2 class="section">{say.owner.waitingCount(waiting.length)}</h2>
          {waiting.length === 0 ? null : <GroupField id="approve-into" label={say.owner.approveInto} value={store.approveInto.value} pick={(v) => { store.approveInto.value = v; }} />}
          {waiting.length === 0 ? <p class="hint" data-none-waiting="">{say.owner.noneWaiting}</p> : <ul class="list" data-waiting-list="">{waiting.map((r) => <RequestRow key={r.gomId} r={r} />)}</ul>}
        </>)}
      {refused.length === 0 ? null : <Folded title={say.owner.refusedCount(refused.length)} attr="refused"><ul class="list" data-refused-list="">{refused.map((r) => <RequestRow key={r.gomId} r={r} />)}</ul></Folded>}
    </>
  );
}
