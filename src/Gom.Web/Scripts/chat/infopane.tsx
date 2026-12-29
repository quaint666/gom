import type { Held } from '../view/held.js';
import type { ComponentChildren, VNode } from 'preact';
import type { Api, BanRow, Conversation, Failure, GroupMember, JoinRequestRow, Person } from '../api.js';
import * as icons from '../view/icons.js';
import { limits } from '../limits.js';
import { menuPoint } from '../menu.js';
import { MenuItem, RowMenu } from '../view/menu.js';
import { Avatar, ErrorBox, Viewable } from '../view/ui.js';
import { matches } from '../search.js';
import { say } from '../say.js';
import { leaveAsk } from '../groupleave.js';
import { dismissDialog } from '../motion.js';
import { viewedAvatarUrl } from '../ui.js';
import { chooseCrop } from '../crop.js';

/** What the group pane needs from the conversation page around it: the lists it keeps, and the bits of the old panel it still shows. */
export interface InfoPaneContext {
  /** Reports this group to the owner; absent where reporting is not offered. */
  report?: (c: Conversation) => void;
  root: HTMLElement;
  api: Api;
  held: Held;
  update(): void;
  /** A person's card, from a tap on a member. */
  openCard(userId: string): void;
  members(conversation: string): GroupMember[] | undefined;
  setMembers(conversation: string, members: GroupMember[]): void;
  /** The conversation list again (a new name or picture arrives with it). */
  refreshList(): Promise<void>;
  /** Asks whether to block the one-to-one chat's person (their card, which asks first). */
  block(c: Conversation): void;
  /** Brings the information panel (beside the thread) or page (on a phone) into view, as a tap on its ⓘ does. */
  showInfo(): void;
  /** Leaves the group (the server first, then the list and the page). */
  leave(conversation: string): Promise<void>;
  /** A tap outside a dialog closes it. */
  outside(close: () => void): (e: MouseEvent) => void;
  /** A one-to-one chat's (or the announcement channel's) picture, and the line under its name; a group has its own. */
  picture(c: Conversation): ComponentChildren;
  subline(c: Conversation): string;
  /** The shared pieces of the conversation's information: what to find in it, what is pinned, pictures and files, disappearing messages. */
  actions(c: Conversation): ComponentChildren;
  pins(c: Conversation): ComponentChildren;
  media(c: Conversation): ComponentChildren;
  disappear(c: Conversation): ComponentChildren;
  safety(c: Conversation): ComponentChildren;
  /** Null: nothing beside the row. Undefined: no row (encryption is off, or not one-to-one). */
  safetyLabel(c: Conversation): string | null | undefined;
  /** Ends the group for everyone (the server first, then the list and the page). */
  disband(conversation: string): Promise<void>;
}

type Sub = 'members' | 'media' | 'disappear' | 'safety' | 'manage';
type Dialog =
  | { kind: 'rename'; draft: string }
  | { kind: 'add'; picked: Set<string>; query: string }
  | { kind: 'ask'; ask: 'remove' | 'handover'; member: GroupMember; ban: boolean }
  | { kind: 'leave' }
  | { kind: 'disband' };

/**
 * A conversation's information, in the panel beside the thread or on a phone's page: its picture, name and a line, three round actions,
 * then rows that open inside the same panel. A group has members, pictures and files, disappearing messages and (for those who manage
 * it) management, with everything a leader or deputy may do done in place, in small dialogs: change the name or picture, add people,
 * make a deputy, hand over, remove. A one-to-one chat and the announcement channel have the same look with pictures and files, and
 * disappearing messages (not the channel). Nothing here leaves the conversation.
 */
export function createInfoPane(ctx: InfoPaneContext) {
  const current$ = ctx.held('');
  const sub$ = ctx.held<Sub | null>(null);
  const dialog$ = ctx.held<Dialog | null>(null);
  const menuFor$ = ctx.held<{ id: string; at: { x: number; y: number } } | null>(null);
  const pictureMenu$ = ctx.held<{ at: { x: number; y: number } } | null>(null);
  const friends$ = ctx.held<Person[] | null>(null);
  const busy$ = ctx.held(false);
  const error$ = ctx.held<Failure | null>(null);
  const status$ = ctx.held('');
  /** What waits for the leader or a deputy: who asked to be added, and who may not come back. */
  const requests$ = ctx.held<JoinRequestRow[]>([]);
  const bans$ = ctx.held<BanRow[]>([]);
  let loadedFor = '';
  /** The group's card (a dialog over the thread, opened from the header's picture or name) is open. */
  const cardOpen$ = ctx.held(false);

  const reset = (id: string) => { current$.value = id; cardOpen$.value = false; sub$.value = null; dialog$.value = null; menuFor$.value = null; pictureMenu$.value = null; friends$.value = null; busy$.value = false; error$.value = null; status$.value = ''; requests$.value = []; bans$.value = []; loadedFor = ''; };
  const mine = (id: string) => ctx.members(id)?.find((m) => m.isMe);
  /** The panel and the card show one conversation at a time: this one now (and what waits for a leader or deputy loads once the members are known). */
  const prepare = (c: Conversation) => {
    if (c.id !== current$.value) reset(c.id);
    if (c.kind === 'group' && loadedFor !== c.id && mayEdit(c.id)) void loadManage(c.id);
  };
  const leads = (id: string) => mine(id)?.role === 'leader';
  const mayEdit = (id: string) => mine(id)?.role === 'leader' || mine(id)?.role === 'deputy';
  /** A leader acts on anyone else; a deputy only on plain members. */
  const manages = (id: string, m: GroupMember) => {
    const me = mine(id);
    return !!me && !m.isMe && (me.role === 'leader' || (me.role === 'deputy' && m.role === 'member'));
  };

  /** The requests and the bans, once for each group the panel shows, and again after a change. */
  async function loadManage(id: string): Promise<void> {
    loadedFor = id;
    const [rq, bn] = await Promise.all([ctx.api.joinRequests(id), ctx.api.bans(id)]);
    if (current$.value !== id) return;
    requests$.value = rq.ok ? rq.data.requests : [];
    bans$.value = bn.ok ? bn.data.bans : [];
  }

  /** Runs a change on the server, then shows the group as it now is; a failure stays in view (in the dialog if one is open). */
  async function run(id: string, call: () => Promise<{ ok: true } | Failure>): Promise<boolean> {
    busy$.value = true; error$.value = null;
    const result = await call();
    busy$.value = false;
    if (!result.ok) { error$.value = result; return false; }
    const fresh = await ctx.api.groupMembers(id);
    if (fresh.ok) ctx.setMembers(id, fresh.data);
    await ctx.refreshList();
    if (mayEdit(id)) await loadManage(id);
    return true;
  }

  const close = () => dismissDialog(ctx.root.querySelector('[data-group-dialog]'), () => { dialog$.value = null; error$.value = null; });
  /** A menu opened where it was asked for: it places itself there and takes the keyboard (view/menu.tsx). */
  const closeMenus = () => { menuFor$.value = null; pictureMenu$.value = null; };

  const roleTag = (m: GroupMember) => m.role === 'leader' ? <span class="tag" data-role="leader">{say.common.leader}</span>
    : m.role === 'deputy' ? <span class="tag" data-role="deputy">{say.common.deputy}</span> : null;

  // ---- the picture

  const picking = () => ctx.root.querySelector<HTMLInputElement>('[data-group-picture-file]')?.click();

  async function setPicture(c: Conversation, file: File): Promise<void> {
    error$.value = null;
    if (file.size > limits().imageBytes) { error$.value = { ok: false, status: 413, error: 'picture_too_large' }; return; }
    const chosen = await chooseCrop(file);
    if (chosen === null) return;
    await run(c.id, () => ctx.api.setGroupAvatar(c.id, file, chosen.crop).then((r) => r.ok ? { ok: true as const } : r));
  }

  const pictureMenuView = (c: Conversation) => {
    if (pictureMenu$.value === null) return null;
    return (
      <RowMenu label={say.settings.changePicture} at={pictureMenu$.value.at} onClose={closeMenus}>
        <MenuItem attr="group-picture-choose" icon={icons.camera()} label={c.avatar ? say.settings.changePicture : say.settings.choosePicture} run={() => { pictureMenu$.value = null; picking(); }} />
        {c.avatar ? <MenuItem attr="group-picture-remove" icon={icons.trash()} label={say.settings.removePicture} danger run={() => {
          pictureMenu$.value = null;
          void run(c.id, () => ctx.api.removeGroupAvatar(c.id).then((r) => r.ok ? { ok: true as const } : r));
        }} /> : null}
      </RowMenu>
    );
  };

  // ---- the top

  /** The group's picture, with the camera badge and its file input for those who may change it (the panel's top and the card's). */
  const pictureBlock = (c: Conversation) => {
    const edit = mayEdit(c.id);
    return (
      <div class="gtop-pic">
        {c.avatar ? <Viewable mark="group-view" label={say.chat.viewAvatar} src={viewedAvatarUrl(c.avatar)} name={c.title ?? ''}><Avatar name={c.title ?? '?'} big picture={c.avatar} large /></Viewable> : <Avatar name={c.title ?? '?'} big />}
        {edit ? (
          <>
            <button class="gtop-cam" type="button" data-group-picture="" aria-haspopup="menu" aria-label={c.avatar ? say.settings.changePicture : say.settings.choosePicture}
              onClick={(e) => { pictureMenu$.value = { at: menuPoint(e) }; }}>{icons.camera()}</button>
            <input class="file-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-group-picture-file="" disabled={busy$.value} tabIndex={-1} aria-hidden="true"
              onChange={(e) => { const input = e.currentTarget; const file = input.files?.[0]; input.value = ''; if (file) void setPicture(c, file); }} />
          </>) : null}
      </div>
    );
  };

  const top = (c: Conversation) => (
    <div class="info-top gtop" data-group-top="">
      {mayEdit(c.id) ? <button class="ib gtop-edit" type="button" data-group-rename="" aria-label={say.chat.renameGroup}
        onClick={() => { dialog$.value = { kind: 'rename', draft: c.title ?? '' }; error$.value = null; }}>{icons.pencil()}</button> : null}
      {pictureBlock(c)}
      <h2 data-group-name="">{c.title ?? '…'}</h2>
      <small>{say.common.members(c.memberCount ?? 0)}</small>
    </div>
  );

  // ---- the rows

  const row = (key: string, icon: VNode, label: string, value: string | null, open: () => void, danger = false, count = 0) => (
    <li><button class={danger ? 'danger' : ''} type="button" data-group-row={key} onClick={open}>
      <span class="lead-i">{icon}</span><span class="t"><b>{label}</b></span>{value === null ? null : <span class="gval">{value}</span>}
      {count === 0 ? null : <span class="badge" data-group-count="" aria-label={say.chat.waitingCount(count)}>{count}</span>}
      <span class="chev">{icons.chevron()}</span></button></li>
  );

  /** A one-to-one chat or the announcement channel: the same look as a group's, with the rows that apply. */
  const plainRest = (c: Conversation) => (
    <>
      <div class="info-top gtop" data-info-top="">
        <div class="gtop-pic">{ctx.picture(c)}</div>
        <h2>{c.title ?? '…'}</h2>
        <small>{ctx.subline(c)}</small>
      </div>
      {ctx.actions(c)}
      {ctx.pins(c)}
      <ul class="nav gnav" data-group-rows="">
        {row('media', icons.image(), say.chat.mediaRow, null, () => { sub$.value = 'media'; })}
        {ctx.safetyLabel(c) === undefined ? null : row('safety', icons.shield(), say.safety.title, ctx.safetyLabel(c)!, () => { sub$.value = 'safety'; })}
        {c.kind === 'announce' ? null : row('disappear', icons.clock(), say.chat.disappear, c.disappearSeconds == null ? say.chat.disappearOffChoice : say.chat.lasts(c.disappearSeconds), () => { sub$.value = 'disappear'; })}
        {c.kind === 'direct' && c.peer !== null && !c.peer.deleted ? <li><button class="danger" type="button" data-info-block="" onClick={() => ctx.block(c)}>
          <span class="lead-i">{icons.block()}</span><span class="t"><b>{say.common.block}</b></span><span class="chev">{icons.chevron()}</span></button></li> : null}
      </ul>
    </>
  );

  const rest = (c: Conversation) => {
    const members = ctx.members(c.id);
    const off = c.disappearSeconds == null;
    return (
      <>
        {top(c)}
        {ctx.actions(c)}
        {ctx.pins(c)}
        <ul class="nav gnav" data-group-rows="">
          {row('members', icons.users(), say.chat.membersHeading, String(members?.length ?? c.memberCount ?? 0), () => { sub$.value = 'members'; })}
          {row('media', icons.image(), say.chat.mediaRow, null, () => { sub$.value = 'media'; })}
          {ctx.safetyLabel(c) === undefined ? null : row('safety', icons.shield(), say.safety.title, null, () => { sub$.value = 'safety'; })}
          {row('disappear', icons.clock(), say.chat.disappear, off ? say.chat.disappearOffChoice : say.chat.lasts(c.disappearSeconds!), () => { sub$.value = 'disappear'; })}
          {mayEdit(c.id) ? row('manage', icons.shield(), say.chat.manageGroup, null, () => { sub$.value = 'manage'; }, false, requests$.value.length) : null}
          {row('leave', icons.signOut(), say.common.leaveGroup, null, () => { dialog$.value = { kind: 'leave' }; error$.value = null; }, true)}
        </ul>
      </>
    );
  };

  // ---- members

  const memberRow = (c: Conversation, m: GroupMember) => {
    const inside = (
      <>
        <Avatar name={m.displayName} small picture={m.avatar} />
        <span class="gm-text"><span class="gm-line"><b class="gm-name">{m.displayName}{m.isMe ? say.chat.youSuffix : ''}</b>{roleTag(m)}</span>{m.gomId ? <small>@{m.gomId}</small> : null}</span>
      </>
    );
    return (
      <li key={m.id} class="gm" data-info-member={m.id}>
        {m.isMe ? <div class="gm-main">{inside}</div>
          : <button class="gm-main" type="button" data-open-card={m.id} onClick={() => ctx.openCard(m.id)}>{inside}</button>}
        <span class="gm-slot">{manages(c.id, m) ? <button class="ib" type="button" data-manage={m.id} aria-haspopup="menu" aria-label={say.group.manage(m.displayName)}
          aria-expanded={menuFor$.value?.id === m.id ? 'true' : 'false'}
          onClick={(e) => { menuFor$.value = { id: m.id, at: menuPoint(e) }; }}>{icons.more()}</button> : null}</span>
      </li>
    );
  };

  const membersView = (c: Conversation) => (
    <>
      <button class="gadd" type="button" data-group-add="" onClick={() => void openAdd()}>
        <span class="lead-i">{icons.users()}</span><b>{say.chat.addPeople}</b></button>
      {status$.value === '' ? null : <p class="hint" role="status" data-add-status="">{status$.value}</p>}
      <ul class="info-list gmembers">{(ctx.members(c.id) ?? []).map((m) => memberRow(c, m))}</ul>
    </>
  );

  const memberMenu = (c: Conversation) => {
    const m = menuFor$.value === null ? undefined : ctx.members(c.id)?.find((x) => x.id === menuFor$.value!.id);
    if (m === undefined || !manages(c.id, m)) return null;
    return (
      <RowMenu key={m.id} label={say.group.manage(m.displayName)} at={menuFor$.value!.at} onClose={closeMenus}>
        {leads(c.id) && m.role === 'member' ? <MenuItem attr="make-deputy" icon={icons.shield()} label={say.group.makeDeputy} run={() => { menuFor$.value = null; void run(c.id, () => ctx.api.setRole(c.id, m.id, 'deputy')); }} /> : null}
        {leads(c.id) && m.role === 'deputy' ? <MenuItem attr="drop-deputy" icon={icons.userMinus()} label={say.group.dropDeputy} run={() => { menuFor$.value = null; void run(c.id, () => ctx.api.setRole(c.id, m.id, 'member')); }} /> : null}
        {leads(c.id) ? <MenuItem attr="hand-over" icon={icons.key()} label={say.group.handOver} run={() => { menuFor$.value = null; dialog$.value = { kind: 'ask', ask: 'handover', member: m, ban: false }; error$.value = null; }} /> : null}
        <MenuItem attr="remove" icon={icons.close()} label={say.group.remove} danger run={() => { menuFor$.value = null; dialog$.value = { kind: 'ask', ask: 'remove', member: m, ban: false }; error$.value = null; }} />
      </RowMenu>
    );
  };

  // ---- management: who waits, who may not come back, and ending the group

  const manageView = (c: Conversation) => (
    <>
      {leads(c.id) ? <label class="gswitch" data-approval-switch=""><input type="checkbox" data-join-approval="" checked={c.joinApproval === true}
        onChange={(e) => { const on = e.currentTarget.checked; void run(c.id, () => ctx.api.setJoinApproval(c.id, on)); }} />
        <span>{say.group.approvalSwitch}</span></label> : null}
      {requests$.value.length === 0 && bans$.value.length === 0 ? <p class="hint" data-manage-empty="">{say.chat.manageEmpty}</p> : null}
      {requests$.value.length === 0 ? null : (
        <>
          <h3>{say.group.waiting}</h3>
          <ul class="info-list gmembers" data-requests="">{requests$.value.map((r) => (
            <li key={r.id} class="gm gm-ask" data-request={r.id}>
              <span class="gm-text"><b class="gm-name">{r.displayName}</b><small>{say.group.wantsToAdd(r.by.displayName)}</small>
                <span class="gm-btns"><button class="btn small" type="button" data-approve="" disabled={busy$.value} onClick={() => void run(c.id, () => ctx.api.approveRequest(c.id, r.id))}>{say.group.approve}</button>
                  <button class="btn secondary small" type="button" data-decline="" disabled={busy$.value} onClick={() => void run(c.id, () => ctx.api.declineRequest(c.id, r.id))}>{say.group.decline}</button></span></span>
            </li>))}</ul>
        </>)}
      {bans$.value.length === 0 ? null : (
        <>
          <h3>{say.group.banned}</h3>
          <ul class="info-list gmembers" data-bans="">{bans$.value.map((b) => (
            <li key={b.id} class="gm" data-ban-row={b.id}>
              <span class="gm-main"><span class="gm-text"><b class="gm-name">{b.displayName}</b></span></span>
              {leads(c.id) ? <button class="btn secondary small" type="button" data-unban="" disabled={busy$.value} onClick={() => void run(c.id, () => ctx.api.unban(c.id, b.id))}>{say.group.unban}</button> : null}
            </li>))}</ul>
        </>)}
      {leads(c.id) ? <ul class="nav gnav"><li><button class="danger" type="button" data-disband="" onClick={() => { dialog$.value = { kind: 'disband' }; error$.value = null; }}>
        <span class="lead-i">{icons.trash()}</span><span class="t"><b>{say.group.disband}</b></span><span class="chev">{icons.chevron()}</span></button></li></ul> : null}
    </>
  );

  const disbandDialog = (c: Conversation) => dlg(say.group.disbandQ, (
    <>
      <p class="hint">{say.group.disbandNote}</p>
      <div class="gd-foot"><button class="btn secondary" type="button" data-cancel-sure="" onClick={close}>{say.common.cancel}</button>
        <button class="btn danger" type="button" data-confirm-sure="" onClick={() => { dialog$.value = null; void ctx.disband(c.id); }}>{say.group.disband}</button></div>
    </>
  ));

  // ---- the dialogs

  /** Each kind of dialog is its own element (the key), so one that replaces another opens afresh. */
  const dlg = (label: string, body: ComponentChildren) => (
    <dialog key={dialog$.value?.kind} class="pcard gdlg" aria-labelledby="gd-title" data-group-dialog="" data-modal="" onClose={close} onClick={ctx.outside(close)}>
      <div class="pcard-head gd-head"><h2 id="gd-title">{label}</h2>
        <button class="ib" type="button" data-gd-close="" aria-label={say.common.close} onClick={close}>{icons.close()}</button></div>
      <ErrorBox failure={error$.value} />{body}
    </dialog>
  );

  async function openAdd(): Promise<void> {
    dialog$.value = { kind: 'add', picked: new Set(), query: '' }; error$.value = null;
    if (friends$.value !== null) return;
    const result = await ctx.api.friends();
    if (result.ok) friends$.value = result.data.friends; else error$.value = result;
  }

  /** Your friends who are not in the group yet (a member shows with a Gom ID, so the Gom ID is how we tell). */
  const addable = (id: string): Person[] => {
    const inside = new Set((ctx.members(id) ?? []).map((m) => m.gomId).filter((g): g is string => g !== null));
    return (friends$.value ?? []).filter((f) => !inside.has(f.gomId));
  };

  async function addPicked(c: Conversation, d: Extract<Dialog, { kind: 'add' }>): Promise<void> {
    let pending = false;
    const ok = await run(c.id, async () => {
      for (const gomId of d.picked) {
        const result = await ctx.api.addMember(c.id, gomId);
        if (!result.ok) return result;
        if (result.data?.status === 'pending') pending = true;
      }
      return { ok: true as const };
    });
    if (!ok) return;
    status$.value = pending ? say.group.askedApproval : '';
    dialog$.value = null;
  }

  const addDialog = (c: Conversation, d: Extract<Dialog, { kind: 'add' }>) => {
    const all = addable(c.id);
    const shown = all.filter((f) => d.query.trim() === '' || matches(`${f.displayName} ${f.gomId}`, d.query));
    return dlg(say.chat.addPeople, (
      <>
        {friends$.value === null && error$.value === null ? <p class="hint" role="status">{say.common.loading}</p> : all.length === 0 && friends$.value !== null ? <p class="hint" data-add-none="">{say.chat.addNone}</p> : (
          <>
            <div class="gsearch">{icons.search()}<input type="search" data-add-search="" autocomplete="off" placeholder={say.chat.addSearch} aria-label={say.chat.addSearch}
              value={d.query} onInput={(e) => { d.query = e.currentTarget.value; }} /></div>
            <ul class="info-list gpick">{shown.map((f) => (
              <li key={f.gomId}><label class="gpick-row" data-addable={f.gomId}>
                <Avatar name={f.displayName} small picture={f.avatar} />
                <span class="gm-text"><b class="gm-name">{f.displayName}</b><small>@{f.gomId}</small></span>
                <input type="checkbox" checked={d.picked.has(f.gomId)}
                  onChange={(e) => { if (e.currentTarget.checked) d.picked.add(f.gomId); else d.picked.delete(f.gomId); ctx.update(); }} /></label></li>))}</ul>
          </>)}
        {c.joinApproval ? <p class="hint">{say.chat.addNeedsApproval}</p> : null}
        <div class="gd-foot"><button class="btn secondary" type="button" data-gd-cancel="" onClick={close}>{say.common.cancel}</button>
          <button class="btn" type="button" data-add-confirm="" disabled={busy$.value || d.picked.size === 0} onClick={() => void addPicked(c, d)}>{d.picked.size === 0 ? say.group.add : say.chat.addConfirm(d.picked.size)}</button></div>
      </>
    ));
  };

  const renameDialog = (c: Conversation, d: Extract<Dialog, { kind: 'rename' }>) => {
    const wanted = d.draft.trim();
    const save = async (e: Event) => {
      e.preventDefault();
      if (busy$.value || wanted === '' || wanted === c.title) return;
      if (await run(c.id, () => ctx.api.renameGroup(c.id, wanted))) { dialog$.value = null; }
    };
    return dlg(say.chat.renameGroup, (
      <form data-rename="" onSubmit={save}>
        <label class="sr-only" for="group-name">{say.group.name}</label>
        <div class="input"><input id="group-name" name="title" type="text" maxlength={limits().nameChars} autocomplete="off" value={d.draft}
          onInput={(e) => { d.draft = e.currentTarget.value; }} /></div>
        <div class="gd-foot"><button class="btn secondary" type="button" data-gd-cancel="" onClick={close}>{say.common.cancel}</button>
          <button class="btn" type="submit" disabled={busy$.value || wanted === '' || wanted === c.title}>{say.settings.saveName}</button></div>
      </form>
    ));
  };

  const askDialog = (c: Conversation, d: Extract<Dialog, { kind: 'ask' }>) => {
    const who = d.member.displayName;
    const text = d.ask === 'remove' ? { q: say.group.removeQ(who), hint: say.group.removeNote(who), yes: say.group.remove }
      : { q: say.group.handOverQ(who), hint: say.group.handOverNote, yes: say.group.handOverYes };
    const go = async () => {
      const call = d.ask === 'remove' ? () => ctx.api.removeMember(c.id, d.member.id, d.ban) : () => ctx.api.handOver(c.id, d.member.id);
      if (await run(c.id, call)) { dialog$.value = null; }
    };
    return dlg(text.q, (
      <>
        <p class="hint">{text.hint}</p>
        {d.ask === 'remove' ? <label class="check"><input type="checkbox" data-ban="" checked={d.ban} onChange={(e) => { d.ban = e.currentTarget.checked; }} /> {say.group.ban}</label> : null}
        <div class="gd-foot"><button class="btn secondary" type="button" data-cancel-sure="" onClick={close}>{say.common.cancel}</button>
          <button class={`btn ${d.ask === 'remove' ? 'danger' : ''}`} type="button" data-confirm-sure="" disabled={busy$.value} onClick={() => void go()}>{text.yes}</button></div>
      </>
    ));
  };

  const leaveDialog = (c: Conversation) => {
    const ask = leaveAsk(mine(c.id)?.role, (ctx.members(c.id)?.length ?? 0) > 1);
    if (ask.handOver) return dlg(say.common.leaveGroup, (
      <>
        <p class="hint" data-info-leader-note="">{ask.note}</p>
        <div class="gd-foot"><button class="btn" type="button" data-gd-cancel="" onClick={close}>{say.common.close}</button></div>
      </>
    ));
    return dlg(say.chat.leaveQ, (
      <>
        <p class="hint">{ask.note}</p>
        <div class="gd-foot"><button class="btn secondary" type="button" data-info-leave-no="" onClick={close}>{say.chat.stay}</button>
          <button class="btn danger" type="button" data-info-leave-yes="" onClick={() => { dialog$.value = null; cardOpen$.value = false; void ctx.leave(c.id); }}>{say.common.leaveGroup}</button></div>
      </>
    ));
  };

  // ---- the card: a short summary of the group, from the header's picture or name (a dialog over the thread, a sheet on a phone)

  /** The first members' pictures; one opens that person's card, and the "⋯" opens the whole list in the panel. */
  const memberStrip = (c: Conversation) => (
    <div class="gstrip" data-card-members="">
      {(ctx.members(c.id) ?? []).slice(0, 5).map((m) => m.isMe ? <span key={m.id} class="gstrip-m" data-card-member={m.id}><Avatar name={m.displayName} small picture={m.avatar} /></span>
        : <button key={m.id} class="gstrip-m" type="button" data-card-member={m.id} aria-label={m.displayName} onClick={() => ctx.openCard(m.id)}><Avatar name={m.displayName} small picture={m.avatar} /></button>)}
      <button key="more" class="gstrip-more" type="button" data-card-more="" aria-label={say.chat.seeAllMembers} onClick={() => show(c, 'members')}>{icons.more()}</button>
    </div>
  );

  const cardView = (c: Conversation) => {
    const edit = mayEdit(c.id);
    const close = () => dismissDialog(ctx.root.querySelector('[data-group-card]'), () => { cardOpen$.value = false; pictureMenu$.value = null; });
    // With the camera's menu open, Escape closes only that (the dialog's own Escape is held back).
    return (
      <dialog key="card" class="pcard gcard" aria-labelledby="gcard-name" data-group-card="" data-modal="" onClose={close} onClick={ctx.outside(close)}
        onKeyDown={(e) => { if (e.key !== 'Escape') return; e.preventDefault(); if (!(e.target as Element).closest('[role="menu"]')) close(); }}>
        <div class="pcard-head gcard-head">
          {edit ? <button class="ib" type="button" data-group-rename="" aria-label={say.chat.renameGroup}
            onClick={() => { dialog$.value = { kind: 'rename', draft: c.title ?? '' }; error$.value = null; }}>{icons.pencil()}</button> : <span />}
          <button class="ib" type="button" data-close-card="" aria-label={say.common.close} onClick={close}>{icons.close()}</button>
        </div>
        <div class="pcard-top gcard-top">
          {pictureBlock(c)}
          <h2 id="gcard-name">{c.title ?? '…'}</h2>
          <small>{say.common.members(c.memberCount ?? 0)}</small>
        </div>
        {edit ? <div class="pcard-actions"><button class="btn small" type="button" data-group-add="" onClick={() => void openAdd()}>{icons.users()} {say.chat.addPeople}</button></div> : null}
        <h3>{say.chat.membersHeading} · {c.memberCount ?? ctx.members(c.id)?.length ?? 0}</h3>
        {memberStrip(c)}
        <ul class="nav gnav">
          {edit ? <li><button type="button" data-card-manage="" onClick={() => show(c, 'manage')}>
            <span class="lead-i">{icons.shield()}</span><span class="t"><b>{say.chat.manageGroup}</b></span>{' '}
            {requests$.value.length === 0 ? null : <span class="badge" aria-label={say.chat.waitingCount(requests$.value.length)}>{requests$.value.length}</span>}
            <span class="chev">{icons.chevron()}</span></button></li> : null}
          {ctx.report === undefined ? null : <li><button type="button" data-card-report="" onClick={() => { cardOpen$.value = false; ctx.report!(c); }}>
            <span class="lead-i">{icons.alert()}</span><span class="t"><b>{say.common.report}</b></span><span class="chev">{icons.chevron()}</span></button></li>}
          <li><button class="danger" type="button" data-card-leave="" onClick={() => { dialog$.value = { kind: 'leave' }; error$.value = null; }}>
            <span class="lead-i">{icons.signOut()}</span><span class="t"><b>{say.common.leaveGroup}</b></span><span class="chev">{icons.chevron()}</span></button></li>
        </ul>
        {pictureMenuView(c)}
      </dialog>
    );
  };

  /** Brings a part of the panel into view (members, management) from the card, and closes the card. */
  function show(c: Conversation, which: 'members' | 'manage'): void {
    prepare(c);
    cardOpen$.value = false; pictureMenu$.value = null;
    sub$.value = which;
    ctx.showInfo();
  }

  // ---- the pane

  const leaveSub = () => { sub$.value = null; menuFor$.value = null; };
  const subHead = (label: string) => (
    <div class="gsub"><button class="ib" type="button" data-group-sub-back="" aria-label={say.common.back} onClick={leaveSub}>{icons.back()}</button><b>{label}</b></div>
  );
  const SUB_TITLES = { members: say.chat.membersHeading, media: say.chat.mediaRow, manage: say.chat.manageGroup, disappear: say.chat.disappear, safety: say.safety.title };
  const subView = (c: Conversation, part: Sub) => part === 'members' ? membersView(c) : part === 'media' ? ctx.media(c) : part === 'manage' ? manageView(c) : part === 'safety' ? ctx.safety(c) : ctx.disappear(c);

  const overlayViews = (c: Conversation) => (
    <>
      {cardOpen$.value ? cardView(c) : pictureMenuView(c)}
      {memberMenu(c)}
      {dialog$.value === null ? null : dialog$.value.kind === 'rename' ? renameDialog(c, dialog$.value) : dialog$.value.kind === 'add' ? addDialog(c, dialog$.value)
        : dialog$.value.kind === 'ask' ? askDialog(c, dialog$.value) : dialog$.value.kind === 'disband' ? disbandDialog(c) : leaveDialog(c)}
    </>
  );

  /** The group changed elsewhere: who waits and who may not come back are asked for again. */
  function stale(): void {
    const id = loadedFor;
    if (id !== '' && mayEdit(id)) void loadManage(id);
  }

  return {
    stale,
    /** Whether a part of the panel (members, pictures, disappearing messages) is open instead of the rows. */
    inSub: (): boolean => sub$.value !== null,
    /** Opens the pictures and files part of the panel (Contacts' "Ảnh, video và tệp"). */
    openMedia(c: Conversation): void { prepare(c); sub$.value = 'media'; },
    /** Opens the group's card (the header's picture or name). */
    openCard(c: Conversation): void { prepare(c); cardOpen$.value = true; },
    /** The part open instead of the rows, its name and the way back, for the one header of a phone's page (UX-37). */
    part(c: Conversation): { title: string; back(): void } | null {
      prepare(c);
      return sub$.value === null ? null : { title: SUB_TITLES[sub$.value], back: leaveSub };
    },
    /** What goes inside the information panel for this group; `headed`: an open part starts with its own name and way back. */
    view(c: Conversation, headed: boolean): ComponentChildren {
      prepare(c);
      return (
        <>
          <div key={sub$.value ?? 'rest'} class="info-view">{sub$.value === null ? (c.kind === 'group' ? rest(c) : plainRest(c)) : <>{headed ? subHead(SUB_TITLES[sub$.value]) : null}{subView(c, sub$.value)}</>}</div>
          {dialog$.value === null && error$.value !== null ? <ErrorBox failure={error$.value} /> : null}
        </>
      );
    },
    /** The menus and dialogs, drawn beside the page (not inside the scrolling panel). */
    overlays: (c: Conversation) => c.id !== current$.value ? null : overlayViews(c),
  };
}
