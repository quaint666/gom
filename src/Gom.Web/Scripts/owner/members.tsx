import type { Member } from '../api.js';
import * as icons from '../view/icons.js';
import { limits } from '../limits.js';
import { matches } from '../search.js';
import { say } from '../say.js';
import { LinkBox, MoreButton } from './common.js';
import { useOwner } from './store.js';

const MemberRow = ({ m }: { m: Member }) => (
  <li class="li" data-member={m.gomId}>
    <div class="t"><b>{m.displayName}{m.isOwner ? <span class="tag">{say.owner.ownerTag}</span> : null}{m.deleted ? <span class="tag">{say.owner.deletedTag}</span> : m.disabled ? <span class="tag">{say.owner.disabledTag}</span> : null}</b><small>@{m.gomId}</small></div>
    {m.isOwner || m.deleted ? null : <MoreButton kind="member" id={m.gomId} label={say.friends.optionsFor(m.displayName)} />}
  </li>
);

/** Everyone, or the locked ones, narrowed by what was typed (without accents), and each member's "..." (a reset link, lock or unlock). */
export function MembersPart() {
  const { store } = useOwner();
  const members = store.members.value;
  const only = store.only.value;
  const query = store.query.value;
  const shown = members.filter((m) => (only === 'all' || m.disabled) && (query.trim() === '' || matches(`${m.displayName} ${m.gomId}`, query)));
  const Tab = ({ id, label, count }: { id: 'all' | 'locked'; label: string; count: number }) => (
    <button class="tab" type="button" role="tab" data-member-filter={id} aria-selected={only === id ? 'true' : 'false'}
      onClick={() => { store.only.value = id; }}>{label} <span class="count">{count}</span></button>
  );
  return (
    <>
      <LinkBox />
      <div class="tabs" role="tablist" aria-label={say.owner.members}><Tab id="all" label={say.owner.everyone} count={members.length} /><Tab id="locked" label={say.owner.disabledTag} count={members.filter((m) => m.disabled).length} /></div>
      <div class="searchfield input">{icons.search()}
        <input type="search" name="member-search" aria-label={say.owner.findMembers} placeholder={say.owner.findMembers} autocomplete="off" maxLength={limits().nameChars}
          value={query} onInput={(e) => { store.query.value = e.currentTarget.value; }} /></div>
      {shown.length === 0 ? <p class="hint" data-no-member="">{say.owner.noMember}</p> : <ul class="list" data-member-list="">{shown.map((m) => <MemberRow key={m.gomId} m={m} />)}</ul>}
    </>
  );
}
