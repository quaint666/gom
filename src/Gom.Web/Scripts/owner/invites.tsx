import type { Invite } from '../api.js';
import { say } from '../say.js';
import { useBusy } from '../view/hooks.js';
import { formatTime } from '../ui.js';
import { Segmented } from '../view/ui.js';
import { Folded, GroupField, LinkBox, MoreButton } from './common.js';
import { useOwner } from './store.js';

export const STATUS: Record<Invite['status'], string> = { active: say.owner.active, full: say.owner.full, revoked: say.owner.revoked, expired: say.owner.expired };

/** What the owner may choose for a new link: how long it works, and how many people it lets in (0 is any number). */
const DAYS = [1, 7, 30] as const;
const USES = [1, 10, 0] as const;

const InviteRow = ({ i }: { i: Invite }) => (
  <li class="li invite" data-invite={i.id} data-status={i.status}>
    <div class="t">
      <b>{STATUS[i.status]}</b>
      <small>{say.owner.inviteLine(i.uses, String(i.maxUses ?? '∞'), formatTime(i.createdAt), i.status === 'expired' ? say.owner.hasExpired : say.owner.expires(formatTime(i.expiresAt)))}</small>
      {i.group ? <small data-invite-group="">{say.owner.intoGroup(i.group.title ?? '…')}</small> : null}
      {i.members.length === 0 ? null : <small data-joined="">{say.owner.joined(i.members.map((m) => `${m.displayName} (@${m.gomId})`).join(', '))}</small>}
    </div>
    {i.status === 'active' ? <MoreButton kind="invite" id={i.id} label={say.owner.inviteOptions} /> : null}
  </li>
);

/** Make a link (how long, how many people, which group), and the links made. */
export function InvitesPart() {
  const { store, do: d } = useOwner();
  const invites = store.invites.value;
  const active = invites.filter((i) => i.status === 'active');
  const past = invites.filter((i) => i.status !== 'active');
  const making = useBusy();
  const make = async (): Promise<void> => { if (!making.start()) return; await d.makeInvite(); making.stop(); };
  return (
    <>
      <div class="card invite-form">
        <div class="field" data-invite-days=""><span class="field-title">{say.owner.validFor}</span>
          <Segmented name="invite-days" label={say.owner.validFor} value={String(store.days.value)} options={DAYS.map((n) => [String(n), say.owner.days(n)] as const)}
            onChange={(v) => { store.days.value = Number(v); }} /></div>
        <div class="field" data-invite-uses=""><span class="field-title">{say.owner.letsIn}</span>
          <Segmented name="invite-uses" label={say.owner.letsIn} value={String(store.uses.value)} options={USES.map((u) => [String(u), u === 0 ? say.owner.anyNumber : say.owner.people(u)] as const)}
            onChange={(v) => { store.uses.value = Number(v); }} /></div>
        <GroupField id="invite-group" label={say.owner.addToGroup} value={store.group.value} pick={(v) => { store.group.value = v; }} />
        <button class="btn" type="button" data-create-invite="" disabled={making.busy} onClick={() => void make()}>{say.owner.makeInvite}</button>
      </div>
      <LinkBox />
      {active.length === 0 ? <p class="hint" data-no-active="">{say.owner.noActive}</p> : <ul class="list" data-active-invites="">{active.map((i) => <InviteRow key={i.id} i={i} />)}</ul>}
      {past.length === 0 ? null : <Folded title={say.owner.pastLinks(past.length)} attr="past"><ul class="list" data-past-invites="">{past.map((i) => <InviteRow key={i.id} i={i} />)}</ul></Folded>}
    </>
  );
}
