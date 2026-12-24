import { useState } from 'preact/hooks';
import type { Api } from '../api.js';
import { ContactPart } from '../owner/contact.js';
import { InvitesPart } from '../owner/invites.js';
import { MembersPart } from '../owner/members.js';
import { PacksPart } from '../owner/packs.js';
import { OwnerMenu, Questions } from '../owner/questions.js';
import { RequestsPart } from '../owner/requests.js';
import { createActions, createStore, OwnerCtx, OWNER_PARTS, type OwnerContext, type OwnerPart } from '../owner/store.js';
import { useOnce } from '../view/hooks.js';
import { mountView } from '../view/mount.js';
import { ErrorBox } from '../view/ui.js';

export { OWNER_PARTS, type OwnerPart };

/** What the Settings menu says under each owner part, asked for when it is drawn and again after a change. */
export interface OwnerCounts { activeInvites: number; waiting: number; signUpOpen: boolean; members: number; packs: number; contacts: number; reports: number }

export async function ownerCounts(api: Api): Promise<OwnerCounts | null> {
  const [i, r, m, p, c, told] = await Promise.all([api.invites(), api.signUpRequests(), api.members(), api.allStickerPacks(), api.contactMessages(), api.reports()]);
  if (!i.ok || !r.ok || !m.ok || !p.ok || !c.ok || !told.ok) return null;
  return {
    activeInvites: i.data.filter((x) => x.status === 'active').length,
    waiting: r.data.requests.filter((x) => !x.refused).length, signUpOpen: r.data.open,
    members: m.data.filter((x) => !x.deleted).length, packs: p.data.length, contacts: c.data.messages.length, reports: told.data.reports.length,
  };
}

/**
 * One owner part: make invites, answer requests to join, see members (a reset link, lock), sticker packs, or the contact form's
 * messages. `changed` is told after anything that changes a count in the Settings menu.
 */
export function mountOwner(root: HTMLElement, api: Api, go: (path: string) => void, origin: string, part: OwnerPart, changed: () => void = () => {}): void {
  mountView(root, <Owner root={root} api={api} go={go} origin={origin} part={part} changed={changed} />);
}

interface OwnerProps { root: HTMLElement; api: Api; go: (path: string) => void; origin: string; part: OwnerPart; changed: () => void }

function Owner({ root, api, go, origin, part, changed }: OwnerProps) {
  const [ctx] = useState<OwnerContext>(() => {
    const store = createStore();
    return { api, part, root, store, do: createActions(api, go, origin, part, changed, store) };
  });
  useOnce(() => { void ctx.do.start(); });
  return (
    <OwnerCtx.Provider value={ctx}>
      <div class="page owner-part" data-owner-part={part}><ErrorBox failure={ctx.store.error.value} />
        {part === 'invites' ? <InvitesPart /> : part === 'requests' ? <RequestsPart /> : part === 'members' ? <MembersPart /> : part === 'stickers' ? <PacksPart /> : <ContactPart />}
      </div>
      <OwnerMenu /><Questions />
    </OwnerCtx.Provider>
  );
}

