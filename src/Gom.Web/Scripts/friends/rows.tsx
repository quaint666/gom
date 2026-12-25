import type { Conversation, Person } from '../api.js';
import * as icons from '../view/icons.js';
import { leaveAsk } from '../groupleave.js';
import { menuPoint } from '../menu.js';
import { say } from '../say.js';
import { useHold } from '../view/menu.js';
import { Avatar, Question } from '../view/ui.js';
import { useFriends } from './store.js';

/** A friend: a tap on the row opens their page on the right, "..." or a held finger opens their menu. */
export function FriendRow({ p }: { p: Person }) {
  const { store, do: d } = useFriends();
  const openMenu = (at: { x: number; y: number }) => {
    if (store.menu.value?.gomId === p.gomId) return;
    store.menu.value = { gomId: p.gomId, at };
  };
  const hold = useHold(openMenu);
  const detail = store.detail.value;
  return (
    <li class="li person" data-friend={p.gomId} {...hold}>
      <button class="rowmain" type="button" data-select="" aria-current={detail?.kind === 'person' && detail.gomId === p.gomId ? 'true' : undefined} onClick={() => void d.openPerson(p)}>
        <Avatar name={p.displayName} picture={p.avatar} />
        <span class="t"><b>{p.displayName}</b><small>@{p.gomId}</small></span></button>
      <button class="ib li-more" type="button" data-more={p.gomId} aria-label={say.friends.optionsFor(p.displayName)} aria-haspopup="menu"
        aria-expanded={store.menu.value?.gomId === p.gomId ? 'true' : 'false'}
        onClick={(e) => openMenu(menuPoint(e))}>{icons.more()}</button>
    </li>
  );
}

/** A group: a tap opens it, "..." or a held finger opens its menu. Leaving asks first, under its row. */
export function GroupRow({ c }: { c: Conversation }) {
  const { store } = useFriends();
  const openMenu = (at: { x: number; y: number }) => {
    if (store.groupMenu.value?.id === c.id) return;
    store.menu.value = null;
    store.groupMenu.value = { id: c.id, at };
  };
  const hold = useHold(openMenu);
  return (
    <>
      <li class="li person" {...hold}>
        <a class="rowmain" href={`/c/${c.id}`} data-group={c.id}><Avatar name={c.title ?? '?'} picture={c.avatar} />
          <span class="t"><b>{c.title ?? '…'}</b><small>{say.common.members(c.memberCount ?? 0)}</small></span></a>
        <button class="ib li-more" type="button" data-more-group={c.id} aria-label={say.friends.optionsFor(c.title ?? '')} aria-haspopup="menu"
          aria-expanded={store.groupMenu.value?.id === c.id ? 'true' : 'false'}
          onClick={(e) => openMenu(menuPoint(e))}>{icons.more()}</button>
      </li>
      {store.leaving.value?.id === c.id ? <LeaveQuestion c={c} /> : null}
    </>
  );
}

/** Leaving asks first: a leader with others in the group is told to hand over instead, with nothing to confirm. */
function LeaveQuestion({ c }: { c: Conversation }) {
  const { store, do: d, api } = useFriends();
  const ask = leaveAsk(c.role, (c.memberCount ?? 0) > 1);
  return (
    <li class="card" role="group" aria-labelledby="leave-q" data-leave-ask={c.id}>
      <p id="leave-q"><b>{ask.handOver ? say.common.leaveGroup : say.chat.leaveQ}</b></p><p class="hint">{ask.note}</p>
      {ask.handOver ? null : <button class="btn danger" type="button" data-confirm-leave="" onClick={() => { store.leaving.value = null; void d.act(c.id, () => api.leaveGroup(c.id)); }}>{say.common.leaveGroup}</button>}
      <button class="btn secondary" type="button" data-cancel-leave="" onClick={() => { store.leaving.value = null; }}>{ask.handOver ? say.common.close : say.chat.stay}</button>
    </li>
  );
}

/** Unfriending and blocking ask first, in the one shape every question has: the person, what happens, a button named for the act. */
export function Sure() {
  const { store, do: d, api } = useFriends();
  const s = store.sure.value;
  if (s === null) return null;
  const name = s.person.displayName;
  const unfriend = s.kind === 'unfriend';
  return (
    <Question
      title={unfriend ? say.common.unfriendQ(name) : say.common.blockQ(name)}
      thing={<div class="question-who" data-sure={s.person.gomId}><Avatar name={name} picture={s.person.avatar} />
        <span class="t"><b>{name}</b><small>@{s.person.gomId}</small></span></div>}
      effect={unfriend ? say.common.unfriendNote : say.common.blockNote(name, true)}
      act={unfriend ? say.common.unfriend : say.common.block}
      danger
      onYes={() => { store.sure.value = null; void d.act(s.person.gomId, () => unfriend ? api.unfriend(s.person.gomId) : api.block(s.person.gomId)); }}
      onNo={() => { store.sure.value = null; }}
    />
  );
}
