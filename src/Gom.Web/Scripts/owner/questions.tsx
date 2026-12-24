import * as icons from '../view/icons.js';
import { say } from '../say.js';
import { formatTime } from '../ui.js';
import { MenuItem, RowMenu } from '../view/menu.js';
import { Question } from '../view/ui.js';
import { STATUS } from './invites.js';
import { useOwner } from './store.js';

/** The open row's actions: a member's reset link and lock or unlock, or an invite's revoke. Each closes the menu first. */
export function OwnerMenu() {
  const { store, root, do: d } = useOwner();
  const menu = store.menu.value;
  if (menu === null) return null;
  const { kind, id } = menu;
  /** Closes the menu; by Escape, a tap outside or "Đóng", the focus goes back to the row's "...". */
  const close = (refocus = true) => {
    store.menu.value = null;
    if (refocus) root.querySelector<HTMLElement>(`[data-row-more="${kind}:${id}"]`)?.focus();
  };
  const pick = (run: () => void) => () => { close(false); run(); };
  if (kind === 'invite') {
    return (
      <RowMenu label={say.owner.inviteOptions} at={menu.at} onClose={() => close()}>
        <MenuItem attr="revoke" icon={icons.block()} label={say.owner.revokeInvite} danger run={pick(() => { store.asking.value = { kind: 'revoke', id, busy: false }; })} />
      </RowMenu>
    );
  }
  const m = store.members.value.find((x) => x.gomId === id);
  if (m === undefined) return null;
  return (
    <RowMenu label={say.friends.optionsFor(m.displayName)} at={menu.at} onClose={() => close()}>
      {m.disabled
        ? <MenuItem attr="enable" icon={icons.unlock()} label={say.owner.enable} run={pick(() => void d.setDisabled(id, false))} />
        : <>
          <MenuItem attr="reset" icon={icons.key()} label={say.owner.makeReset} run={pick(() => { store.asking.value = { kind: 'reset', id, busy: false }; })} />
          <MenuItem attr="disable" icon={icons.lock()} label={say.owner.disable} danger run={pick(() => { store.asking.value = { kind: 'lock', id, busy: false }; })} />
        </>}
    </RowMenu>
  );
}

/** The question being asked before something hard to undo: locking an account, revoking an invite, deleting a letter or a pack. */
export function Questions() {
  const { store, do: d, api } = useOwner();
  const a = store.asking.value;
  if (a === null) return null;
  const no = () => { store.asking.value = null; };
  const yes = (run: () => Promise<void>) => () => { store.asking.value = { ...a, busy: true }; void run().then(() => { store.asking.value = null; }); };
  if (a.kind === 'lock') {
    const m = store.members.value.find((x) => x.gomId === a.id);
    if (m === undefined) return null;
    return <Question title={say.owner.lockQ} thing={<><b>{m.displayName}</b><small>@{m.gomId}</small></>} effect={say.owner.lockEffect} act={say.owner.lockAct} danger busy={a.busy}
      onYes={yes(() => d.setDisabled(a.id, true))} onNo={no} />;
  }
  if (a.kind === 'reset') {
    const m = store.members.value.find((x) => x.gomId === a.id);
    if (m === undefined) return null;
    const off = a.turnOffTwoStep === true;
    return (
      <Question title={say.owner.resetQ} thing={<><b>{m.displayName}</b><small>@{m.gomId}</small></>} effect={say.owner.resetEffect} act={say.owner.resetAct} busy={a.busy}
        onYes={yes(() => d.makeReset(a.id, off))} onNo={no}>
        <div class="pick"><input type="checkbox" id="reset-two-step" data-reset-two-step="" checked={off}
          onChange={(e) => { store.asking.value = { ...a, turnOffTwoStep: e.currentTarget.checked }; }} />
          <label for="reset-two-step">{say.owner.resetTurnOff}</label></div>
      </Question>
    );
  }
  if (a.kind === 'revoke') {
    const i = store.invites.value.find((x) => x.id === a.id);
    if (i === undefined) return null;
    return <Question title={say.owner.revokeQ} thing={<><b>{STATUS[i.status]}</b><small>{say.owner.inviteLine(i.uses, String(i.maxUses ?? '∞'), formatTime(i.createdAt), say.owner.expires(formatTime(i.expiresAt)))}</small></>}
      effect={say.owner.revokeEffect} act={say.owner.revokeAct} danger busy={a.busy} onYes={yes(() => d.revoke(a.id))} onNo={no} />;
  }
  if (a.kind === 'wipe') {
    const p = store.packs.value.find((x) => x.id === a.id);
    if (p === undefined) return null;
    return <Question title={say.owner.wipeTitle(p.name)} thing={<small>{say.owner.wipeThing(p.maker ?? store.ownName.value, p.count)}</small>}
      effect={say.owner.wipeEffect} act={say.owner.wipePack} danger busy={a.busy} onYes={yes(() => d.wipePack(a.id))} onNo={no} />;
  }
  const c = store.contacts.value.find((x) => x.id === a.id);
  if (c === undefined) return null;
  return <Question title={say.owner.letterQ} thing={<><small>{formatTime(c.createdAt)}</small><span class="request-note">{c.body}</span></>}
    effect={say.owner.letterEffect} act={say.owner.letterAct} danger busy={a.busy} onYes={yes(async () => { await d.answer(() => api.deleteContact(a.id)); })} onNo={no} />;
}
