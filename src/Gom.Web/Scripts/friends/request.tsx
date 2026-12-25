import { useLayoutEffect, useRef } from 'preact/hooks';
import * as icons from '../view/icons.js';
import { dismissDialog } from '../motion.js';
import { say } from '../say.js';
import { formatTime, outside } from '../ui.js';
import { Avatar, CoverStrip, ErrorBox } from '../view/ui.js';
import { useFriends } from './store.js';

/** Someone who asked, as Gom's own person card shows them, with the three answers. Nothing is sent until one is chosen. */
export function RequestCard() {
  const { store, do: d, api } = useFriends();
  const dialog = useRef<HTMLDialogElement>(null);
  const k = store.request.value;
  // Drawn once, then opened as a modal one (the rest of the page cannot be reached; Escape closes it).
  useLayoutEffect(() => {
    const el = dialog.current;
    if (el !== null && !el.open) { if (typeof el.showModal === 'function') el.showModal(); else el.setAttribute('open', ''); }
  });
  if (k === null) return null;
  const p = k.from;
  const c = k.card;
  const name = p.displayName;
  const close = () => dismissDialog(dialog.current, () => { store.request.value = null; });
  return (
    <dialog ref={dialog} class="pcard request" aria-labelledby="request-name" data-request-card="" onClose={close} onClick={outside(close)}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
      <div class="pcard-head pf-head"><b>{say.friends.requestTitle}</b><button class="ib" type="button" data-close-request="" aria-label={say.common.close} onClick={close}>{icons.close()}</button></div>
      <CoverStrip cover={c?.cover} />
      <div class="pf-who"><Avatar name={name} big picture={c?.avatar ?? p.avatar} large />
        <div class="pf-name"><h2 id="request-name">{name}</h2><small>@{p.gomId}</small></div></div>
      {k.error === null ? null : <ErrorBox failure={k.error} />}
      {c === null ? null : <p class="hint request-note" data-request-how="">{c.commonGroups.length > 0 ? say.friends.foundInGroup : say.friends.foundByGomId} · {formatTime(p.createdAt)}</p>}
      {c?.about ? <><h3>{say.common.about}</h3><p class="pf-about" data-request-about="">{c.about}</p></> : null}
      <p class="hint request-note">{say.friends.acceptNote(name)}</p>
      {k.asking ? (
        <div class="ask" role="group" aria-labelledby="request-q" data-request-ask="">
          <p id="request-q"><b>{say.common.blockQ(name)}</b><br /><span class="hint">{say.common.blockNote(name, false)}</span></p>
          <button class="btn small" type="button" data-request-block-yes="" onClick={() => void d.answer(p.gomId, () => api.block(p.gomId))}>{say.common.block}</button>
          <button class="btn secondary small" type="button" data-request-block-no="" onClick={() => { store.request.value = { ...k, asking: false }; }}>{say.common.no}</button>
        </div>) : (
        <div class="pcard-actions">
          <button class="btn small" type="button" data-action="accept" onClick={() => void d.answer(p.gomId, () => api.acceptFriend(p.gomId), p)}>{say.friends.accept}</button>
          <button class="btn secondary small" type="button" data-action="decline" onClick={() => void d.answer(p.gomId, () => api.withdrawFriend(p.gomId))}>{say.friends.decline}</button>
          <button class="btn secondary small danger-text" type="button" data-action="block" onClick={() => { store.request.value = { ...k, asking: true }; }}>{say.common.block}</button>
        </div>)}
    </dialog>
  );
}
