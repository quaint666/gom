import type { ComponentChildren } from 'preact';
import * as icons from '../view/icons.js';
import { menuPoint } from '../menu.js';
import { say } from '../say.js';
import { Picker } from '../view/ui.js';
import { useOwner } from './store.js';

/** The "..." of a row: opens its menu, which closes again to this button. */
export function MoreButton({ kind, id, label }: { kind: 'member' | 'invite'; id: string; label: string }) {
  const { store } = useOwner();
  const m = store.menu.value;
  return (
    <button class="ib li-more" type="button" data-row-more={`${kind}:${id}`} aria-label={label} aria-haspopup="menu"
      aria-expanded={m?.kind === kind && m.id === id ? 'true' : 'false'}
      onClick={(e) => { store.menu.value = { kind, id, at: menuPoint(e) }; }}>{icons.more()}</button>
  );
}

/** A link just made, with its note and a way to copy it. */
export function LinkBox() {
  const { store, do: d } = useOwner();
  const link = store.link.value;
  if (link === null) return null;
  return (
    <div class="card">
      <label for="link">{say.owner.linkOnce}</label>
      <div class="input"><input id="link" data-link="" readOnly type="text" value={link.url} />
        <button class="ib" type="button" data-copy="" aria-label={say.friends.copyLink} onClick={() => void d.copyLink()}>{icons.copy()}</button></div>
      <p class="hint">{link.note}</p>
      <p class="hint" role="status">{store.copied.value}</p>
    </div>
  );
}

/** A choice of one of the owner's groups, or none; shown only when there is a group to choose. */
export function GroupField({ id, label, value, pick }: { id: string; label: string; value: string; pick: (v: string) => void }) {
  const { store } = useOwner();
  const groups = store.groups.value;
  if (groups.length === 0) return null;
  return <Picker id={id} label={label} value={value} options={[['', say.owner.noGroup], ...groups.map((g): [string, string] => [g.id, g.title])]} onChange={pick} />;
}

/** A list that starts folded: past links, refused requests. Its count is in its title, so nothing hides unseen. */
export const Folded = ({ title, attr, children }: { title: string; attr: string; children: ComponentChildren }) => (
  <details class="fold" data-fold={attr}><summary>{icons.chevron()}<span>{title}</span></summary>{children}</details>
);
