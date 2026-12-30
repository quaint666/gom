import { useLayoutEffect, useState } from 'preact/hooks';
import type { Api } from '../api.js';
import { RequestCard } from '../friends/request.js';
import { MenuColumn } from '../friends/list.js';
import { Pane } from '../friends/panes.js';
import { Sure } from '../friends/rows.js';
import { createActions, createStore, FriendsCtx, type FriendsContext } from '../friends/store.js';
import { OfflineNote } from '../view/offline.js';
import * as icons from '../view/icons.js';
import { forgetHold } from '../menu.js';
import { say } from '../say.js';
import { MenuItem, RowMenu } from '../view/menu.js';
import { mountView } from '../view/mount.js';
import { SHOWN } from '../shell.js';
import { useOnce } from '../view/hooks.js';
import { useFriends } from '../friends/store.js';

/** Contacts: friends and groups in two tabs with a search, and adding by ID or by your own link, answering requests, unfriending, blocking. */
export function mountFriends(root: HTMLElement, api: Api, go: (path: string) => void, origin: string): void {
  forgetHold();
  root.classList.add('has-foot');   // the page fills the window, so the foot bar rests at the bottom whatever is loaded
  mountView(root, <Friends root={root} api={api} go={go} origin={origin} />);
}

function Friends({ root, api, go, origin }: { root: HTMLElement; api: Api; go: (path: string) => void; origin: string }) {
  const [ctx] = useState<FriendsContext>(() => {
    const store = createStore();
    return { api, go, origin, store, do: createActions(api, go, origin, store) };
  });
  const { store } = ctx;
  useOnce(() => { void ctx.do.start(); });
  useLayoutEffect(() => {
    const again = () => { store.error.value = null; void (store.user.value === null ? ctx.do.start() : ctx.do.reload()); };
    root.addEventListener(SHOWN, again);
    return () => root.removeEventListener(SHOWN, again);
  }, []);
  useLayoutEffect(() => { addEventListener('popstate', ctx.do.popped); return () => removeEventListener('popstate', ctx.do.popped); }, []);
  const detail = store.detail.value;
  const now = store.nowFriends.value;
  return (
    <FriendsCtx.Provider value={ctx}>
      <div class="settings contacts" data-open={detail === null ? '' : detail.kind}>
        <OfflineNote />
        <MenuColumn />
        <Pane />
      </div>
      <FriendMenu /><GroupMenu /><PlusMenu /><Sure /><RequestCard />
      {now === null ? null : (
        <div class="toast" role="status" data-now-friends=""><span>{say.friends.nowFriends(now.displayName)}</span>
          <button class="btn small" type="button" data-message-now="" onClick={() => void ctx.do.message(now.gomId)}>{say.chat.message}</button></div>)}
    </FriendsCtx.Provider>
  );
}

/** The open friend's menu: write to them, start a group with them, or (asking first, under their row) unfriend or block. */
function FriendMenu() {
  const { store, go, do: d } = useFriends();
  const m = store.menu.value;
  const p = m === null ? undefined : store.lists.value.friends.find((f) => f.gomId === m.gomId);
  if (m === null || p === undefined) return null;
  const ask = (kind: 'unfriend' | 'block') => () => { store.menu.value = null; store.sure.value = { kind, person: p }; };
  /** Closes the menu without a choice; the focus goes back to the friend's "...". */
  const close = () => { store.menu.value = null; document.querySelector<HTMLElement>(`[data-more="${m.gomId}"]`)?.focus(); };
  return (
    <RowMenu label={say.friends.optionsFor(p.displayName)} at={m.at} onClose={close}>
      <MenuItem attr="message" icon={icons.send()} label={say.chat.message} run={() => { store.menu.value = null; void d.message(p.gomId); }} />
      <MenuItem attr="group-with" icon={icons.users()} label={say.chat.groupWith(p.displayName)} run={() => go(`/groups/new?with=${encodeURIComponent(p.gomId)}`)} />
      <MenuItem attr="unfriend" icon={icons.userMinus()} label={say.common.unfriend} run={ask('unfriend')} />
      <MenuItem attr="block" icon={icons.block()} label={say.common.block} run={ask('block')} danger />
    </RowMenu>
  );
}

/** A group's menu in Contacts: write in it, see its card, mute it (until turned back on), or leave it (asking first, under its row). */
function GroupMenu() {
  const { store, go, do: d, api } = useFriends();
  const m = store.groupMenu.value;
  const c = m === null ? undefined : store.groups.value.find((g) => g.id === m.id);
  if (m === null || c === undefined) return null;
  const muted = c.muted === true && (c.mutedUntil == null || new Date(c.mutedUntil).getTime() > Date.now());
  const close = () => { store.groupMenu.value = null; document.querySelector<HTMLElement>(`[data-more-group="${m.id}"]`)?.focus(); };
  const choose = (run: () => void) => () => { store.groupMenu.value = null; run(); };
  return (
    <RowMenu label={say.friends.optionsFor(c.title ?? '')} at={m.at} onClose={close}>
      <MenuItem attr="open-group" icon={icons.send()} label={say.chat.message} run={choose(() => go(`/c/${c.id}`))} />
      <MenuItem attr="group-info" icon={icons.info()} label={say.chat.groupInfo} run={choose(() => go(`/c/${c.id}?card=1`))} />
      {muted
        ? <MenuItem attr="unmute-group" icon={icons.bell()} label={say.common.unmute} run={choose(() => void d.act(c.id, () => api.setMute(c.id, false)))} />
        : <MenuItem attr="mute-group" icon={icons.bellOff()} label={say.common.mute} run={choose(() => void d.act(c.id, () => api.setMute(c.id, true)))} />}
      <MenuItem attr="leave-group" icon={icons.signOut()} label={say.common.leaveGroup} danger
        run={choose(() => { store.leaving.value = c; })} />
    </RowMenu>
  );
}

/** The "+" menu: one icon over the list, two ways in. */
function PlusMenu() {
  const { store, go, do: d } = useFriends();
  const m = store.plusMenu.value;
  if (m === null) return null;
  const close = () => { store.plusMenu.value = null; document.querySelector<HTMLElement>('[data-plus]')?.focus(); };
  return (
    <RowMenu label={say.friends.plus} at={m.at} onClose={close}>
      <MenuItem attr="add-friend" icon={icons.userPlus()} label={say.friends.addFriend} run={() => { store.plusMenu.value = null; d.open({ kind: 'add' }); }} />
      <MenuItem attr="new-group" icon={icons.users()} label={say.friends.newGroup} run={() => go('/groups/new')} />
    </RowMenu>
  );
}
