import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import { signal, type Signal } from '@preact/signals';
import type { Api, ContactMessage, Failure, Invite, Issued, JoinRequest, Member, OwnerPack } from '../api.js';
import { limits } from '../limits.js';
import { say } from '../say.js';

/**
 * The owner's parts of Settings, each a page of its own at /settings/{code} (H: one long page made the lists hard to read and easy to
 * press wrong). Storage is the sixth (storage.tsx). Pages.cs and settings/sections.ts list the same codes.
 */
export const OWNER_PARTS = ['invites', 'requests', 'members', 'stickers', 'contact'] as const;
export type OwnerPart = typeof OWNER_PARTS[number];

/** The question being asked before something hard to undo: locking an account, revoking an invite, deleting a contact letter or a pack. */
export interface Asking { kind: 'lock' | 'reset' | 'revoke' | 'letter' | 'wipe'; id: string; busy: boolean; turnOffTwoStep?: boolean }

/** What the owner's parts share: what the server last said and what the open part has chosen. */
export interface OwnerStore {
  invites: Signal<Invite[]>;
  members: Signal<Member[]>;
  /** A link just made (an invite or a reset), shown once with its note. */
  link: Signal<{ url: string; note: string } | null>;
  copied: Signal<string>;
  error: Signal<Failure | null>;
  query: Signal<string>;
  /** Members: everyone, or only the locked ones. */
  only: Signal<'all' | 'locked'>;
  days: Signal<number>;
  uses: Signal<number>;
  /** The owner's groups that new people can be put in (they lead it or are a deputy), and the one chosen for a link or for approving. */
  groups: Signal<{ id: string; title: string }[]>;
  group: Signal<string>;
  approveInto: Signal<string>;
  /** Asking to join: whether it is open, and who asked (waiting first, then refused). */
  signUpOpen: Signal<boolean>;
  requests: Signal<JoinRequest[]>;
  /** The request being refused: asked first, so a refusal is never one stray tap. */
  refusing: Signal<string | null>;
  /** Messages from the privacy page's form, newest first. */
  contacts: Signal<ContactMessage[]>;
  /** The open "..." menu: whose row, and where it was opened (none on a phone, where it is a sheet). */
  menu: Signal<{ kind: 'member' | 'invite'; id: string; at: { x: number; y: number } } | null>;
  /** Every sticker pack, with its maker, and what went wrong with one. */
  packs: Signal<OwnerPack[]>;
  packError: Signal<Failure | null>;
  /** Who the owner is (their own packs, made before makers were known, have no maker). */
  ownGomId: Signal<string>;
  ownName: Signal<string>;
  asking: Signal<Asking | null>;
}

export function createStore(): OwnerStore {
  return {
    invites: signal([]), members: signal([]), link: signal(null), copied: signal(''), error: signal(null), query: signal(''), only: signal('all'),
    days: signal(limits().inviteDefaultDays), uses: signal(limits().inviteDefaultUses), groups: signal([]), group: signal(''), approveInto: signal(''),
    signUpOpen: signal(false), requests: signal([]), refusing: signal(null), contacts: signal([]), menu: signal(null), packs: signal([]), packError: signal(null),
    ownGomId: signal(''), ownName: signal(''), asking: signal(null),
  };
}

type Done = { ok: true } | Failure;

/** What the page asks of the server, for the part that is open. `changed` is told after anything that changes a count in the Settings menu. */
export function createActions(api: Api, go: (path: string) => void, origin: string, part: OwnerPart, changed: () => void, s: OwnerStore) {
  async function loadPacks(): Promise<void> {
    const [result, me] = await Promise.all([api.allStickerPacks(), api.me()]);
    if (result.ok) s.packs.value = result.data; else s.packError.value = result;
    if (me.ok) { s.ownGomId.value = me.data.gomId; s.ownName.value = me.data.displayName; }
  }

  /** What this part shows, and nothing else. */
  async function reload(): Promise<void> {
    if (part === 'stickers') { await loadPacks(); return; }
    if (part === 'invites') { const i = await api.invites(); if (i.ok) s.invites.value = i.data; else s.error.value = i; }
    if (part === 'invites' || part === 'requests') {
      const c = await api.conversations();
      if (c.ok) s.groups.value = c.data.filter((x) => x.kind === 'group' && (x.role === 'leader' || x.role === 'deputy')).map((x) => ({ id: x.id, title: x.title ?? '…' }));
    }
    if (part === 'members') { const m = await api.members(); if (m.ok) s.members.value = m.data; else s.error.value = m; }
    if (part === 'requests') { const r = await api.signUpRequests(); if (r.ok) { s.signUpOpen.value = r.data.open; s.requests.value = r.data.requests; } else s.error.value = r; }
    if (part === 'contact') { const c = await api.contactMessages(); if (c.ok) s.contacts.value = c.data.messages; else s.error.value = c; }
  }

  const show = (issued: Issued, note: string) => { s.link.value = { url: origin + issued.path, note }; s.copied.value = ''; s.error.value = null; };

  /** Approve, refuse or delete a request, or delete a message; then the list again, and the menu's count. */
  async function answer(act: () => Promise<Done>): Promise<void> {
    s.error.value = null;
    const result = await act();
    if (!result.ok) s.error.value = result;
    await reload();
    changed();
  }

  async function setOpen(open: boolean): Promise<void> {
    s.error.value = null;
    // The box has already turned in the person's hand; the part is drawn again only when what it reads changes, so a refusal puts it back
    // by changing the value there and back, never by leaving it as it was.
    s.signUpOpen.value = open;
    const result = await api.setSignUpOpen(open);
    if (!result.ok) { s.signUpOpen.value = !open; s.error.value = result; }
    changed();
  }

  async function makeInvite(): Promise<void> {
    const days = s.days.value;
    const uses = s.uses.value;
    const group = s.group.value;
    const result = await api.createInvite(group === '' ? { days, uses } : { days, uses, group });
    if (!result.ok) { s.error.value = result; return; }
    const into = s.groups.value.find((g) => g.id === group);
    show(result.data, say.owner.inviteMade(days, uses === 0 ? say.owner.anyone : uses === 1 ? say.owner.onePerson : say.owner.upTo(uses))
      + (into === undefined ? '' : ` ${say.owner.inviteGroup(into.title)}`));
    await reload();
    changed();
  }

  async function makeReset(gomId: string, turnOffTwoStep: boolean): Promise<void> {
    const result = await api.resetLink(gomId, turnOffTwoStep);
    if (!result.ok) { s.error.value = result; return; }
    show(result.data, say.owner.resetMade);
  }

  async function setDisabled(gomId: string, disabled: boolean): Promise<void> {
    const result = await (disabled ? api.disableMember(gomId) : api.enableMember(gomId));
    if (!result.ok) { s.error.value = result; return; }
    s.error.value = null;
    await reload();
  }

  async function revoke(id: string): Promise<void> {
    const result = await api.revokeInvite(id);
    if (!result.ok) { s.error.value = result; return; }
    await reload();
    changed();
  }

  async function copyLink(): Promise<void> {
    const link = s.link.value;
    if (link === null) return;
    try { await navigator.clipboard.writeText(link.url); s.copied.value = say.friends.copied; } catch { s.copied.value = say.friends.copyFailed; }
  }

  async function setStandard(id: string, standard: boolean): Promise<void> {
    s.packError.value = null;
    const result = await api.setPackStandard(id, standard);
    if (!result.ok) s.packError.value = result;
    await loadPacks();
  }

  async function wipePack(id: string): Promise<void> {
    const result = await api.removeStickerPack(id);
    if (!result.ok) s.packError.value = result;
    await loadPacks();
    changed();
  }

  async function start(): Promise<void> {
    const result = await api.me();
    if (!result.ok) {
      if (result.error === 'unauthorized') go('/sign-in'); else s.error.value = result;
      return;
    }
    if (!result.data.isOwner) { go('/'); return; }
    await reload();
  }

  return { reload, answer, setOpen, makeInvite, makeReset, setDisabled, revoke, copyLink, setStandard, wipePack, start };
}

export type OwnerActions = ReturnType<typeof createActions>;

export interface OwnerContext { api: Api; part: OwnerPart; root: HTMLElement; store: OwnerStore; do: OwnerActions }
export const OwnerCtx = createContext<OwnerContext | null>(null);
export function useOwner(): OwnerContext {
  const ctx = useContext(OwnerCtx);
  if (ctx === null) throw new Error('A part of the owner page was drawn outside the page.');
  return ctx;
}
