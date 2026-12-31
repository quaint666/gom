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

/** Whether the address asks for the add-friend form, as the chat list's "+" does (CON-13); it is then Contacts' own address again. */
function askedToAdd(): boolean {
  if (location.pathname !== '/friends' || !new URLSearchParams(location.search).has('add')) return false;
  history.replaceState(history.state, '', location.pathname);
  return true;
}

function Friends({ root, api, go, origin }: { root: HTMLElement; api: Api; go: (path: string) => void; origin: string }) {
  const [ctx] = useState<FriendsContext>(() => {
    const store = createStore();
    // There from the first drawing for one who came to add a friend.
    if (askedToAdd()) store.detail.value = { kind: 'add' };
    return { api, go, origin, store, do: createActions(api, go, origin, store) };
  });
  const { store } = ctx;
  const comeToAdd = () => { if (askedToAdd()) ctx.do.open({ kind: 'add' }); };
  useOnce(() => { void ctx.do.start(); });
  useLayoutEffect(() => {
    const again = () => { store.error.value = null; void (store.user.value === null ? ctx.do.start() : ctx.do.reload()); };
    root.addEventListener(SHOWN, again);
    return () => root.removeEventListener(SHOWN, again);
  }, []);
  useLayoutEffect(() => {
    // Kept while the person is elsewhere, the page is told of the address by this as well as of the back button.
    const moved = () => { ctx.do.popped(); comeToAdd(); };
    addEventListener('popstate', moved);
    return () => removeEventListener('popstate', moved);
  }, []);
  const detail = store.detail.value;
  const now = store.nowFriends.value;
  return (
    <FriendsCtx.Provider value={ctx}>
      <div class="settings contacts" data-open={detail === null ? '' : detail.kind}>
        <OfflineNote />
        <MenuColumn />
        <Pane />
      </div>
      <FriendMenu /><GroupMenu /><Sure /><RequestCard />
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
