import { listTime } from '../chat/model.js';
import * as icons from '../view/icons.js';
import { say } from '../say.js';
import { coverUrl, viewedAvatarUrl } from '../ui.js';
import { noCorrection } from '../view/attrs.js';
import { useBusy } from '../view/hooks.js';
import { Avatar, CoverStrip, ErrorBox, Viewable } from '../view/ui.js';
import { useFriends } from './store.js';

/** Asking by Gom ID, and your own link to send. */
function AddPane() {
  const { store, do: d, origin } = useFriends();
  const action = useBusy();
  const user = store.user.value;
  if (user === null) return null;

  async function onAdd(event: Event): Promise<void> {
    event.preventDefault();
    const id = store.friendId.value.trim();
    if (id === '' || !action.start()) return;
    try { await d.ask(id); } finally { action.stop(); }
  }

  return (
    <div class="part contact" data-add-pane="">
      <form class="card" data-add="" onSubmit={(e) => void onAdd(e)}>
        <label for="friend-id">{say.friends.byGomId}</label>
        <div class="input"><span class="prefix" aria-hidden="true">@</span>
          <input id="friend-id" name="friendId" type="text" autocomplete="off" autocapitalize="none" ref={noCorrection} enterkeyhint="send"
            value={store.friendId.value} onInput={(e) => { store.friendId.value = e.currentTarget.value; }} />
          <button class="ib" type="submit" aria-label={say.friends.sendRequest} disabled={action.busy}>{icons.send()}</button></div>
        <p class="hint" role="status" data-add-status="">{store.status.value}</p>
      </form>
      <div class="card">
        <label for="my-link">{say.friends.myLink}</label>
        <div class="input"><input id="my-link" data-mylink="" readOnly type="text" value={origin + '/add/' + user.gomId} />
          <button class="ib" type="button" data-copy="" aria-label={say.friends.copyLink} onClick={() => void d.copyLink()}>{icons.copy()}</button></div>
        <p class="hint">{say.friends.myLinkNote}</p>
        <p class="hint" role="status" data-copy-status="">{store.copied.value}</p>
      </div>
    </div>
  );
}

/** Who asked, each with Accept and Decline; a tap on the name opens their card. */
function RequestsPane() {
  const { store, do: d, api } = useFriends();
  const incoming = store.lists.value.incoming;
  return (
    <div class="part contact" data-requests-pane="">
      {incoming.length === 0 ? <p class="hint" data-empty="">{say.friends.noRequests}</p> : (
        <ul class="list">{incoming.map((p) => (
          <li key={p.gomId} class="li person" data-incoming={p.gomId}>
            <button class="rowmain" type="button" data-action="open-request" onClick={() => void d.openRequest(p)}><Avatar name={p.displayName} picture={p.avatar} />
              <span class="t"><b>{p.displayName}</b><small>@{p.gomId} · {listTime(p.createdAt, new Date())}</small></span></button>
            <div class="acts request-acts">
              <button class="btn small" type="button" data-action="accept" onClick={() => void d.answer(p.gomId, () => api.acceptFriend(p.gomId), p)}>{say.friends.accept}</button>
              <button class="btn secondary small" type="button" data-action="decline" onClick={() => void d.answer(p.gomId, () => api.withdrawFriend(p.gomId))}>{say.friends.decline}</button>
            </div>
          </li>))}</ul>)}
    </div>
  );
}

/** A friend's page: wallpaper, picture, name and ID, about, the actions as round buttons with their words, rows, and (apart) the two that end things. */
function PersonPane({ gomId }: { gomId: string }) {
  const { store, do: d } = useFriends();
  const p = store.lists.value.friends.find((f) => f.gomId === gomId);
  if (p === undefined) return <div class="part contact"><p class="hint" data-empty="">{say.friends.pickOne}</p></div>;
  const c = store.cards.value.get(gomId);
  const pic = c?.avatar ?? p.avatar;
  return (
    <div class="part contact" data-person={gomId}>
      <div class="contact-cover">{c?.cover
        ? <Viewable mark="contact-cover" label={say.chat.viewCover} src={coverUrl(c.cover)} name={p.displayName} wide><CoverStrip cover={c.cover} /></Viewable> : <CoverStrip cover={null} />}</div>
      <div class="info-top gtop contact-top">{pic
        ? <Viewable mark="contact-picture" label={say.chat.viewAvatar} src={viewedAvatarUrl(pic)} name={p.displayName}><Avatar name={p.displayName} big picture={pic} large /></Viewable>
        : <Avatar name={p.displayName} big picture={null} />}
        <h2>{p.displayName}</h2><small>@{p.gomId}</small>
        {c?.about ? <p class="pf-about" data-about="">{c.about}</p> : null}</div>
      <div class="info-actions">
        <button class="btn primary" type="button" data-action="message" onClick={() => void d.message(p.gomId)}>{icons.send()}{say.chat.message}</button>
        <button class="btn" type="button" data-action="call" onClick={() => void d.message(p.gomId, '?call=1')}>{icons.call()}{say.calls.callShort}</button>
      </div>
      <ul class="nav gnav apart" data-person-danger="">
        <li><button class="danger" type="button" data-row="unfriend" onClick={() => { store.sure.value = { kind: 'unfriend', person: p }; }}>
          <span class="lead-i">{icons.userMinus()}</span><span class="t"><b>{say.common.unfriend}</b></span><span class="chev">{icons.chevron()}</span></button></li>
        <li><button class="danger" type="button" data-row="block" onClick={() => { store.sure.value = { kind: 'block', person: p }; }}>
          <span class="lead-i">{icons.block()}</span><span class="t"><b>{say.common.block}</b></span><span class="chev">{icons.chevron()}</span></button></li>
      </ul>
    </div>
  );
}

/** The title of the right-hand pane. */
function paneTitle(store: ReturnType<typeof useFriends>['store']): string {
  const detail = store.detail.value;
  if (detail?.kind === 'add') return say.friends.addFriend;
  if (detail?.kind === 'requests') return say.friends.incoming;
  if (detail?.kind === 'person') return store.lists.value.friends.find((f) => f.gomId === detail.gomId)?.displayName ?? say.friends.title;
  return say.friends.title;
}

/** The right-hand pane (a page of its own on a phone): what the left column opened, or a hint to pick one. */
export function Pane() {
  const { store, do: d } = useFriends();
  const detail = store.detail.value;
  return (
    <div class="settings-pane contacts-pane">
      <header class="bar">
        <button class="ib" type="button" data-back="" aria-label={say.common.back} onClick={d.closeDetail}>{icons.back()}</button>
        <h1>{paneTitle(store)}</h1>
      </header>
      {detail === null ? <div class="empty welcome" data-pick=""><div class="big-icon">{icons.users()}</div><p class="lead">{say.friends.pickOne}</p></div>
        : <div class="page" key={detail.kind === 'person' ? detail.gomId : detail.kind}><ErrorBox failure={store.error.value} />{detail.kind === 'add' ? <AddPane /> : detail.kind === 'requests' ? <RequestsPane /> : <PersonPane gomId={detail.gomId} />}</div>}
    </div>
  );
}
