import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mountOwner, ownerCounts, type OwnerPart } from '../Scripts/pages/owner.js';
import { say } from '../Scripts/say.js';
import { fail, fakeApi, flush, ok, text } from './helpers.js';

/**
 * The owner's parts of Settings, by what they must do (docs/requirements.md: OWN-1, OWN-6, OWN-8, MED-16). Every title starts with the
 * requirement it shows. These are the cases owner.test.ts leaves open: the counts under the menu, what is told after a change, what a
 * refusal looks like, and the edges of each list.
 */

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

const owner = { id: 'u0', gomId: 'boss', displayName: 'Boss', isOwner: true };
const invite = (id: string, status: 'active' | 'full' | 'revoked' | 'expired', extra: object = {}) =>
  ({ id, createdAt: '2026-12-01T09:00:00Z', expiresAt: '2026-12-08T09:00:00Z', uses: 0, maxUses: 10, status, members: [], ...extra });
const member = (gomId: string, extra: object = {}) => ({ gomId, displayName: gomId.toUpperCase(), isOwner: false, disabled: false, createdAt: '2026-11-25T00:00:00Z', ...extra });
const joinRequest = (gomId: string, refused = false) => ({ gomId, displayName: gomId.toUpperCase(), note: `note ${gomId}`, requestedAt: '2026-12-01T09:00:00Z', refused });
const pack = (id: string, over: object = {}) => ({ id, name: `Bộ ${id}`, standard: false, maker: 'Lan', makerGomId: 'lan', count: 2, stickers: [{ id: `${id}-1`, code: 'x1' }], ...over });

function mount(part: OwnerPart, over: Record<string, unknown> = {}, changed = vi.fn(), go = vi.fn()) {
  const api = fakeApi({
    me: vi.fn(async () => ok(owner)),
    invites: vi.fn(async () => ok([])), members: vi.fn(async () => ok([])), conversations: vi.fn(async () => ok([])),
    ...over,
  });
  mountOwner(root, api, go, 'https://gom.test', part, changed);
  return { api, changed, go };
}
const tap = async (selector: string) => { root.querySelector<HTMLElement>(selector)!.click(); await flush(); };
const hasError = () => root.querySelector('[role="alert"], .error') !== null;

describe('what the Settings menu says under each row', () => {
  const every = () => ({
    invites: vi.fn(async () => ok([invite('a', 'active'), invite('b', 'active'), invite('c', 'full'), invite('d', 'revoked')])),
    signUpRequests: vi.fn(async () => ok({ open: true, requests: [joinRequest('x'), joinRequest('y', true), joinRequest('z')] })),
    members: vi.fn(async () => ok([member('a'), member('b', { deleted: true }), member('c')])),
    allStickerPacks: vi.fn(async () => ok([pack('p1'), pack('p2'), pack('p3')])),
    contactMessages: vi.fn(async () => ok({ messages: [{ id: 'm1', body: 'hi', replyTo: null, createdAt: '2026-12-01T09:00:00Z' }] })),
  });

  it('OWN-8: counts only the working links, the requests still waiting and the members not deleted', async () => {
    expect(await ownerCounts(fakeApi(every()))).toEqual({ activeInvites: 2, waiting: 2, signUpOpen: true, members: 2, packs: 3, contacts: 1, reports: 0 });
  });

  it.each(['invites', 'signUpRequests', 'members', 'allStickerPacks', 'contactMessages'])('OWN-8: says nothing at all when %s could not be had', async (which) => {
    expect(await ownerCounts(fakeApi({ ...every(), [which]: vi.fn(async () => fail('server', 500)) }))).toBeNull();
  });
});

describe('who may open it, and what a refusal looks like', () => {
  it('ACC-17: a signed-out visitor is sent to sign in', async () => {
    const { go } = mount('invites', { me: vi.fn(async () => fail('unauthorized', 401)) });
    await flush();
    expect(go).toHaveBeenCalledWith('/sign-in');
  });

  it('UX-4: a failure of the server says so, and nothing is listed', async () => {
    const { go, api } = mount('invites', { me: vi.fn(async () => fail('server', 500)) });
    await flush();
    expect(go).not.toHaveBeenCalled();
    expect(hasError()).toBe(true);
    expect(api.invites).not.toHaveBeenCalled();
  });

  it('UX-4: a list the server will not give says so', async () => {
    mount('members', { members: vi.fn(async () => fail('server', 500)) });
    await flush();
    expect(hasError()).toBe(true);
  });

  it('OWN-6: the owner has no "..." and nor does a deleted member; a locked one is marked and offered only "enable"', async () => {
    mount('members', { members: vi.fn(async () => ok([member('boss', { isOwner: true }), member('gone', { deleted: true }), member('lock', { disabled: true }), member('ok')])) });
    await flush();
    expect(root.querySelector('[data-member="boss"] [data-row-more]')).toBeNull();
    expect(root.querySelector('[data-member="gone"] [data-row-more]')).toBeNull();
    expect(text(root.querySelector('[data-member="gone"]')!)).toContain(say.owner.deletedTag);
    expect(text(root.querySelector('[data-member="lock"]')!)).toContain(say.owner.disabledTag);
    await tap('[data-row-more="member:lock"]');
    expect([...root.querySelectorAll('[data-row-actions] [role="menuitem"]')].map((b) => text(b))).toEqual([say.owner.enable]);
  });
});

describe('invites', () => {
  it('OWN-1: an expired link says it has expired, a working one when it will', async () => {
    mount('invites', { invites: vi.fn(async () => ok([invite('a', 'active'), invite('b', 'expired')])) });
    await flush();
    expect(text(root.querySelector('[data-invite="a"]')!)).toContain(say.owner.expires('').trim().split(' ')[0]!);
    expect(text(root.querySelector('[data-invite="b"]')!)).toContain(say.owner.hasExpired);
    expect(text(root.querySelector('[data-invite="a"]')!)).not.toContain(say.owner.hasExpired);
  });

  it('OWN-1: a link with no limit shows an infinity sign, and one nobody has used has no joined line', async () => {
    mount('invites', { invites: vi.fn(async () => ok([invite('a', 'active', { maxUses: null })])) });
    await flush();
    expect(text(root.querySelector('[data-invite="a"]')!)).toContain('∞');
    expect(root.querySelector('[data-invite="a"] [data-joined]')).toBeNull();
  });

  it('UX-10: the revoke question names the link, with how many came and "∞" when it has no limit', async () => {
    mount('invites', { invites: vi.fn(async () => ok([invite('a', 'active', { maxUses: null, uses: 3 })])) });
    await flush();
    await tap('[data-row-more="invite:a"]');
    await tap('[data-revoke]');
    expect(text(root.querySelector('[data-question-thing]')!)).toContain('∞');
    expect(text(root.querySelector('[data-question-thing]')!)).toContain(say.owner.active);
  });

  it('UX-2: while a revoke is being answered the button is off, so it cannot be sent twice', async () => {
    let finish: (v: unknown) => void = () => {};
    const revokeInvite = vi.fn(() => new Promise((r) => { finish = r; }));
    mount('invites', { invites: vi.fn(async () => ok([invite('a', 'active')])), revokeInvite });
    await flush();
    await tap('[data-row-more="invite:a"]');
    await tap('[data-revoke]');
    await tap('[data-question-yes]');
    expect(root.querySelector<HTMLButtonElement>('[data-question-yes]')!.disabled).toBe(true);
    root.querySelector<HTMLButtonElement>('[data-question-yes]')!.click(); await flush();
    expect(revokeInvite).toHaveBeenCalledTimes(1);
    finish(ok(undefined)); await flush();
    expect(root.querySelector('[data-question]')).toBeNull();
  });

  it('UX-4: a link that could not be made says why and shows no link', async () => {
    mount('invites', { createInvite: vi.fn(async () => fail('server', 500)) });
    await flush();
    await tap('[data-create-invite]');
    expect(hasError()).toBe(true);
    expect(root.querySelector('[data-link]')).toBeNull();
  });

  it('UX-2: two taps on "make a link" in the same instant make one', async () => {
    const createInvite = vi.fn(() => new Promise<never>(() => {}));
    mount('invites', { createInvite });
    await flush();
    const button = root.querySelector<HTMLButtonElement>('[data-create-invite]')!;
    button.click(); button.click(); await flush();
    expect(createInvite).toHaveBeenCalledTimes(1);
  });

  it('OWN-8: the menu is told when a link is made and when one is revoked', async () => {
    const { changed } = mount('invites', { createInvite: vi.fn(async () => ok({ path: '/join/abc' })), invites: vi.fn(async () => ok([invite('a', 'active')])) });
    await flush();
    await tap('[data-create-invite]');
    expect(changed).toHaveBeenCalledTimes(1);
    await tap('[data-row-more="invite:a"]');
    await tap('[data-revoke]');
    await tap('[data-question-yes]');
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('UX-4: a link that could not be revoked says why, and the menu is not told', async () => {
    const { changed } = mount('invites', { invites: vi.fn(async () => ok([invite('a', 'active')])), revokeInvite: vi.fn(async () => fail('server', 500)) });
    await flush();
    await tap('[data-row-more="invite:a"]');
    await tap('[data-revoke]');
    await tap('[data-question-yes]');
    expect(hasError()).toBe(true);
    expect(changed).not.toHaveBeenCalled();
  });

  it('UX-11: closing a row\'s menu with Escape puts the focus back on its "..."', async () => {
    mount('invites', { invites: vi.fn(async () => ok([invite('a', 'active')])) });
    await flush();
    await tap('[data-row-more="invite:a"]');
    root.querySelector('[data-row-actions]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await flush();
    expect(root.querySelector('[data-row-actions]')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('[data-row-more="invite:a"]'));
    expect(root.querySelector('[data-row-more="invite:a"]')!.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('members', () => {
  const three = () => vi.fn(async () => ok([member('an'), member('bo', { disabled: true }), member('cu')]));

  it('OWN-8: the tabs say which is chosen, and each counts its own', async () => {
    mount('members', { members: three() });
    await flush();
    const tab = (id: string) => root.querySelector(`[data-member-filter="${id}"]`)!;
    expect(tab('all').getAttribute('aria-selected')).toBe('true');
    expect(tab('locked').getAttribute('aria-selected')).toBe('false');
    expect(text(tab('all'))).toContain('3');
    expect(text(tab('locked'))).toContain('1');
    await tap('[data-member-filter="locked"]');
    expect(tab('all').getAttribute('aria-selected')).toBe('false');
    expect(tab('locked').getAttribute('aria-selected')).toBe('true');
  });

  it('OWN-8: a search of spaces narrows nothing, and the search works inside the locked tab', async () => {
    mount('members', { members: three() });
    await flush();
    const find = (v: string) => { const f = root.querySelector<HTMLInputElement>('input[name="member-search"]')!; f.value = v; f.dispatchEvent(new Event('input', { bubbles: true })); };
    find('   '); await flush();
    expect(root.querySelectorAll('[data-member]')).toHaveLength(3);
    await tap('[data-member-filter="locked"]');
    find('cu'); await flush();
    expect(root.querySelectorAll('[data-member]')).toHaveLength(0);
    expect(root.querySelector('[data-no-member]')).not.toBeNull();
  });

  it('UX-4: a reset link that could not be made says why', async () => {
    mount('members', { members: three(), resetLink: vi.fn(async () => fail('server', 500)) });
    await flush();
    await tap('[data-row-more="member:an"]');
    await tap('[data-reset]');
    await tap('[data-question-yes]');
    expect(hasError()).toBe(true);
    expect(root.querySelector('[data-link]')).toBeNull();
  });

  it('UX-10: locking asks first and the account is not locked until the yes; a refusal is said', async () => {
    const { api } = mount('members', { members: three(), disableMember: vi.fn(async () => fail('server', 500)) });
    await flush();
    await tap('[data-row-more="member:an"]');
    await tap('[data-disable]');
    expect(api.disableMember).not.toHaveBeenCalled();
    expect(text(root.querySelector('[data-question-thing]')!)).toContain('AN');
    await tap('[data-question-yes]');
    expect(api.disableMember).toHaveBeenCalledWith('an');
    expect(hasError()).toBe(true);
  });

  it('OWN-1: unlocking is at once, with no question, and a refusal is said', async () => {
    const { api } = mount('members', { members: three(), enableMember: vi.fn(async () => fail('server', 500)) });
    await flush();
    await tap('[data-row-more="member:bo"]');
    await tap('[data-enable]');
    expect(root.querySelector('[data-question]')).toBeNull();
    expect(api.enableMember).toHaveBeenCalledWith('bo');
    expect(hasError()).toBe(true);
  });
});

describe('requests to join', () => {
  it('INV-7: opening sign-up is sent, the box stays on and the menu is told', async () => {
    const setSignUpOpen = vi.fn(async () => ok(undefined));
    const { changed } = mount('requests', { signUpRequests: vi.fn(async () => ok({ open: false, requests: [] })), setSignUpOpen });
    await flush();
    await tap('[data-sign-up-open]');
    expect(setSignUpOpen).toHaveBeenCalledWith(true);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(root.querySelector<HTMLInputElement>('[data-sign-up-open]')!.checked).toBe(true);
  });

  it('UX-14: the sign-up switch goes back, and says why, when the server refuses', async () => {
    mount('requests', { signUpRequests: vi.fn(async () => ok({ open: false, requests: [] })), setSignUpOpen: vi.fn(async () => fail('server', 500)) });
    await flush();
    await tap('[data-sign-up-open]');
    expect(hasError()).toBe(true);
    expect(root.querySelector<HTMLInputElement>('[data-sign-up-open]')!.checked).toBe(false);
  });

  it('INV-9: with sign-up closed and nobody waiting there is no list and no group choice; open, it says nobody waits', async () => {
    mount('requests', { signUpRequests: vi.fn(async () => ok({ open: false, requests: [] })) });
    await flush();
    expect(root.querySelector('[data-none-waiting]')).toBeNull();
    mount('requests', { signUpRequests: vi.fn(async () => ok({ open: true, requests: [] })) });
    await flush();
    expect(root.querySelector('[data-none-waiting]')).not.toBeNull();
    expect(root.querySelector('[data-picker="approve-into"]')).toBeNull();
  });

  it('INV-9: refused requests are folded away and can be removed, but not refused again', async () => {
    mount('requests', { signUpRequests: vi.fn(async () => ok({ open: true, requests: [joinRequest('w'), joinRequest('r', true)] })) });
    await flush();
    expect(root.querySelector('[data-waiting-list] [data-join-request="w"] [data-refuse]')).not.toBeNull();
    expect(root.querySelector('[data-fold="refused"] [data-join-request="r"] [data-refuse]')).toBeNull();
    expect(root.querySelector('[data-fold="refused"] [data-join-request="r"] [data-delete-request]')).not.toBeNull();
  });

  it('INV-10: approving into a chosen group sends that group, and into none sends only the person; each is told to the menu', async () => {
    const groups = [{ id: 'g1', kind: 'group', title: 'Nhà', role: 'leader', peer: null }, { id: 'g2', kind: 'group', title: 'Xóm', role: 'member', peer: null }];
    const approveJoin = vi.fn(async () => ok(undefined));
    const { changed } = mount('requests', { conversations: vi.fn(async () => ok(groups)), approveJoin, signUpRequests: vi.fn(async () => ok({ open: true, requests: [joinRequest('w')] })) });
    await flush();
    expect([...root.querySelectorAll('[data-picker="approve-into"] [data-value]')].map((b) => b.getAttribute('data-value'))).toEqual(['', 'g1']);
    await tap('[data-approve]');
    expect(approveJoin).toHaveBeenLastCalledWith('w');
    root.querySelector<HTMLButtonElement>('[data-picker="approve-into"] [data-value="g1"]')!.click(); await flush();
    await tap('[data-approve]');
    expect(approveJoin).toHaveBeenLastCalledWith('w', 'g1');
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('UX-4: an answer refused says why', async () => {
    mount('requests', { refuseJoin: vi.fn(async () => fail('server', 500)), signUpRequests: vi.fn(async () => ok({ open: true, requests: [joinRequest('w')] })) });
    await flush();
    await tap('[data-refuse]');
    expect(root.querySelector('[data-refuse-ask]')).not.toBeNull();
    await tap('[data-refuse-yes]');
    expect(hasError()).toBe(true);
  });

  it('OWN-8: "Không" on a refusal asks nothing of the server and takes the question away', async () => {
    const { api } = mount('requests', { signUpRequests: vi.fn(async () => ok({ open: true, requests: [joinRequest('w')] })) });
    await flush();
    await tap('[data-refuse]');
    await tap('[data-refuse-no]');
    expect(root.querySelector('[data-refuse-ask]')).toBeNull();
    expect(api.refuseJoin).not.toHaveBeenCalled();
  });
});

describe('sticker packs', () => {
  const lanPack = pack('p1');
  const bossPack = pack('p2', { maker: null, makerGomId: null, standard: true });

  it('MED-16: a pack of someone else shows no "standard" switch and has the button that removes it; the owner\'s has the switch and no button', async () => {
    mount('stickers', { allStickerPacks: vi.fn(async () => ok([lanPack, bossPack])) });
    await flush();
    expect(root.querySelector('[data-pack="p1"] [data-pack-standard]')).toBeNull();
    expect(root.querySelector('[data-pack="p1"] [data-wipe-pack]')).not.toBeNull();
    expect(root.querySelector('[data-pack="p2"] [data-pack-standard]')).not.toBeNull();
    expect(root.querySelector('[data-pack="p2"] [data-wipe-pack]')).toBeNull();
  });

  it('MED-16: a pack made by the owner themself, with their Gom ID, is theirs too', async () => {
    mount('stickers', { allStickerPacks: vi.fn(async () => ok([pack('p3', { makerGomId: 'boss', maker: 'Boss' })])) });
    await flush();
    expect(root.querySelector('[data-pack="p3"] [data-pack-standard]')).not.toBeNull();
  });

  it('MED-16: a pack stays open or shut as it was left, through the list being drawn again', async () => {
    const { api } = mount('stickers', { allStickerPacks: vi.fn(async () => ok([lanPack, pack('p4')])) });
    await flush();
    const details = (id: string) => root.querySelector<HTMLDetailsElement>(`[data-pack="${id}"]`)!;
    expect(details('p1').open).toBe(false);
    details('p1').open = true; details('p1').dispatchEvent(new Event('toggle'));
    details('p4').open = true; details('p4').dispatchEvent(new Event('toggle'));
    details('p4').open = false; details('p4').dispatchEvent(new Event('toggle'));
    await tap('[data-pack="p1"] [data-wipe-pack]');
    await tap('[data-question-no]');
    api.allStickerPacks.mockClear();
    await tap('[data-wipe-pack]');
    await tap('[data-question-yes]');
    expect(details('p1').open).toBe(true);
    expect(details('p4').open).toBe(false);
  });

  it('MED-16: each sticker of an open pack is drawn, and a pack with none draws no grid', async () => {
    mount('stickers', { allStickerPacks: vi.fn(async () => ok([lanPack, pack('p5', { stickers: [], count: 0 })])) });
    await flush();
    expect(root.querySelectorAll('[data-pack="p1"] [data-pack-sticker]')).toHaveLength(1);
    expect(root.querySelector('[data-pack="p1"] .stk-grid')).not.toBeNull();
    expect(root.querySelector('[data-pack="p5"] .stk-grid')).toBeNull();
    expect(root.querySelector('[data-pack="p1"] img')!.getAttribute('draggable')).toBe('false');
  });

  it('UX-4: removing a pack is told to the menu, a refusal is said, and so is a refused "standard"', async () => {
    const { changed } = mount('stickers', { allStickerPacks: vi.fn(async () => ok([lanPack, bossPack])), removeStickerPack: vi.fn(async () => fail('server', 500)), setPackStandard: vi.fn(async () => fail('server', 500)) });
    await flush();
    await tap('[data-pack="p1"] [data-wipe-pack]');
    await tap('[data-question-yes]');
    expect(hasError()).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    const box = root.querySelector<HTMLInputElement>('[data-pack="p2"] [data-pack-standard] input')!;
    box.checked = false; box.dispatchEvent(new Event('change', { bubbles: true })); await flush();
    expect(hasError()).toBe(true);
  });

  it('UX-14: the "standard" switch of a pack goes back when the server refuses', async () => {
    mount('stickers', { allStickerPacks: vi.fn(async () => ok([bossPack])), setPackStandard: vi.fn(async () => fail('server', 500)) });
    await flush();
    await tap('[data-pack="p2"] [data-pack-standard] input');
    expect(root.querySelector<HTMLInputElement>('[data-pack="p2"] [data-pack-standard] input')!.checked).toBe(true);
    expect(hasError()).toBe(true);
  });

  it('UX-4: a list of packs the server will not give says so', async () => {
    mount('stickers', { allStickerPacks: vi.fn(async () => fail('server', 500)) });
    await flush();
    expect(hasError()).toBe(true);
  });
});

describe('letters from the privacy page', () => {
  it('UX-4: a letter that could not be deleted says why, and the menu is told either way', async () => {
    const messages = [{ id: 'm1', body: 'hi', replyTo: null, createdAt: '2026-12-01T09:00:00Z' }];
    const { changed } = mount('contact', { contactMessages: vi.fn(async () => ok({ messages })), deleteContact: vi.fn(async () => fail('server', 500)) });
    await flush();
    await tap('[data-delete-contact]');
    await tap('[data-question-yes]');
    expect(hasError()).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('OWN-5: a letter that gives a way to answer shows it, and one that does not shows none', async () => {
    const messages = [{ id: 'm1', body: 'hi', replyTo: 'a@b.c', createdAt: '2026-12-01T09:00:00Z' }, { id: 'm2', body: 'yo', replyTo: null, createdAt: '2026-12-01T09:00:00Z' }];
    mount('contact', { contactMessages: vi.fn(async () => ok({ messages })) });
    await flush();
    expect(text(root.querySelector('[data-contact="m1"]')!)).toContain('a@b.c');
    expect(text(root.querySelector('[data-contact="m2"]')!)).not.toContain(' · ');
  });
});
