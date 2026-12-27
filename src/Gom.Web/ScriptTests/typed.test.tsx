import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSettings } from '../Scripts/pages/settings.js';
import { draftStore, forgetTyped, outboxStore, watchForget } from '../Scripts/typed.js';
import { fail, fakeApi, fill, flush, ok, text } from './helpers.js';

let root: HTMLElement;
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); root = document.createElement('div'); document.body.replaceChildren(root); });

const me = { id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false };
const item = (clientId: string) => ({ conversation: 'c1', clientId, body: 'chưa gửi', createdAt: '2026-12-01T09:00:00Z' });

/** What the browser holds for a person: their unsent messages and what they were typing. */
function leave(gomId: string, unsent: number): void {
  for (let i = 0; i < unsent; i++) outboxStore(gomId).add(item(`${gomId}-${i}`));
  draftStore(gomId).save('c1', 'đang gõ dở');
}
const held = (gomId: string) => ({ unsent: outboxStore(gomId).load().length, draft: draftStore(gomId).load('c1') });
const nothing = { unsent: 0, draft: '' };

async function settings(over: Record<string, unknown> = {}, at = '/settings') {
  const api = fakeApi({ me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok([])), blocks: vi.fn(async () => ok([])), pushState: vi.fn(async () => fail('unknown', 404)), ...over });
  const go = vi.fn();
  mountSettings(root, api, go, undefined, undefined, { path: () => at, push: () => undefined, replace: () => undefined, onPop: () => undefined, back: () => undefined } as never);
  await flush();
  return { api, go };
}
const tap = async (selector: string) => { root.querySelector<HTMLElement>(selector)!.click(); await flush(); };

/** The app is quit and opened again: what lasts only as long as a window is gone. */
const restart = () => sessionStorage.clear();

describe('a draft over a restart', () => {
  afterEach(() => { delete document.body.dataset['bundled']; });

  it('PLT-45: in the Linux app, it is still there after the app is restarted, and signing out removes it', () => {
    document.body.dataset['bundled'] = '';
    leave('mom', 0);
    restart();
    expect(held('mom').draft).toBe('đang gõ dở');
    forgetTyped('mom');
    restart();
    expect(held('mom')).toEqual(nothing);
  });

  // no requirement: a browser may be shared, so what was typed goes with its tab
  it('in a browser, it goes with the tab', () => {
    leave('mom', 0);
    restart();
    expect(held('mom').draft).toBe('');
  });
});

describe('what was typed, after signing out', () => {
  it('ACC-27: signing out removes that person\'s drafts, and no one else\'s', async () => {
    leave('mom', 0); leave('dad', 1);
    const { go } = await settings();
    await tap('button[data-signout]');
    expect(go).toHaveBeenCalledWith('/sign-in');
    expect(held('mom')).toEqual(nothing);
    expect(held('dad')).toEqual({ unsent: 1, draft: 'đang gõ dở' });
  });

  it('ACC-27: with messages unsent, says how many will be lost and waits', async () => {
    leave('mom', 2);
    const { api, go } = await settings();
    await tap('button[data-signout]');
    expect(text(root.querySelector('[data-unsent-ask]')!)).toContain('2 tin chưa gửi sẽ bị xóa');
    expect(api.signOut).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();
    expect(held('mom').unsent).toBe(2);
  });

  // no requirement: the safe answer is the one in reach
  it('puts the focus on Cancel and brings the question into view', async () => {
    leave('mom', 1);
    const shown = vi.fn();
    Element.prototype.scrollIntoView = shown;
    await settings();
    await tap('button[data-signout]');
    expect(document.activeElement).toBe(root.querySelector('[data-unsent-cancel]'));
    expect(shown).toHaveBeenCalled();
  });

  it('ACC-27: a message written down twice is one message', async () => {
    outboxStore('mom').add(item('same'));
    outboxStore('mom').add(item('same'));
    await settings();
    await tap('button[data-signout]');
    expect(text(root.querySelector('[data-unsent-ask]')!)).toContain('1 tin chưa gửi sẽ bị xóa');
  });

  it('ACC-27: cancelling keeps them and stays signed in', async () => {
    leave('mom', 1);
    const { api } = await settings();
    await tap('button[data-signout]');
    await tap('[data-unsent-cancel]');
    expect(root.querySelector('[data-unsent-ask]')).toBeNull();
    expect(api.signOut).not.toHaveBeenCalled();
    expect(held('mom')).toEqual({ unsent: 1, draft: 'đang gõ dở' });
  });

  it('ACC-27: saying yes signs out and removes them', async () => {
    leave('mom', 1);
    const { api, go } = await settings();
    await tap('button[data-signout]');
    await tap('[data-unsent-yes]');
    expect(api.signOut).toHaveBeenCalled();
    expect(go).toHaveBeenCalledWith('/sign-in');
    expect(held('mom')).toEqual(nothing);
  });

  it('ACC-27: a sign-out that fails removes nothing', async () => {
    leave('mom', 0);
    await settings({ signOut: vi.fn(async () => fail('server', 500)) });
    await tap('button[data-signout]');
    expect(held('mom').draft).toBe('đang gõ dở');
  });

  it('ACC-27: deleting the account removes them', async () => {
    leave('mom', 1);
    await settings({ deleteAccount: vi.fn(async () => ok(undefined)) }, '/settings/account');
    fill(root, '#delete-confirm', 'mom');
    fill(root, 'input[name="delete-password"]', 'secret one');
    await flush();
    root.querySelector('[data-delete-account]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(held('mom')).toEqual(nothing);
  });

  it('ACC-27: a session ended some other way keeps them', async () => {
    leave('mom', 1);
    await settings({ me: vi.fn(async () => fail('unauthorized', 401)) });
    expect(held('mom')).toEqual({ unsent: 1, draft: 'đang gõ dở' });
  });

  it('ACC-27: a second tab drops its drafts and cannot write the messages back', () => {
    watchForget();
    leave('lan', 1);
    const openInThisTab = outboxStore('lan');
    const typing = draftStore('lan');
    localStorage.removeItem('gom-outbox:lan');   // what the other tab did in the storage the tabs share
    localStorage.setItem('gom-forgot:lan', '1');
    window.dispatchEvent(new StorageEvent('storage', { key: 'gom-forgot:lan', newValue: '1' }));
    openInThisTab.add(item('late'));
    typing.save('c1', 'còn nữa');
    expect(held('lan')).toEqual(nothing);
  });

  it('ACC-27: a chat still running in the page that signed out cannot write them back', () => {
    const running = { outbox: outboxStore('hoa'), drafts: draftStore('hoa') };
    running.outbox.add(item('stuck'));
    forgetTyped('hoa');
    running.outbox.add(item('stuck'));   // its retry, or its answer, arrives late
    running.drafts.save('c1', 'còn nữa');
    expect(held('hoa')).toEqual(nothing);
  });

  it('ACC-27: another tab cannot write them back before it has heard of the sign-out', () => {
    const running = outboxStore('cuc');
    running.add(item('stuck'));
    localStorage.removeItem('gom-outbox:cuc');   // what the other tab did; its signal has not arrived here
    localStorage.setItem('gom-forgot:cuc', '123');
    running.add(item('stuck'));
    expect(held('cuc').unsent).toBe(0);
  });

  it('ACC-27: signing in again holds new messages as before', () => {
    leave('mai', 1);
    forgetTyped('mai');
    leave('mai', 1);
    expect(held('mai')).toEqual({ unsent: 1, draft: 'đang gõ dở' });
  });
});

describe('the unsent messages of one person', () => {
  // no requirement: that one message is dropped alone is how the queue is kept
  it('a message sent or thrown away leaves the others, and the last one leaves nothing kept', () => {
    const store = outboxStore('mom');
    store.add(item('a')); store.add(item('b'));
    store.remove('a');
    expect(store.load().map((x) => x.clientId)).toEqual(['b']);
    store.remove('b');
    expect(localStorage.getItem('gom-outbox:mom')).toBeNull();
  });

  // no requirement: an emptied box leaves nothing typed behind
  it('a draft typed away is not kept', () => {
    draftStore('mom').save('c1', 'x');
    draftStore('mom').save('c1', '');
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith('gom-draft:'))).toEqual([]);
  });
});

