import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pusher } from '../Scripts/push.js';
import { mountSettings, type SettingsNav } from '../Scripts/pages/settings.js';
import { say } from '../Scripts/say.js';
import { errorText } from '../Scripts/text.js';
import { fail, fakeApi, fill, flush, ok, text } from './helpers.js';

/**
 * Settings, by what it must do (docs/requirements.md: SET, ACC, NOT, OWN). Every title starts with the requirement it shows. These are the
 * cases settings.test.ts leaves open: what is told when something is refused, how a part is opened by a click, and what stays off.
 */

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });
afterEach(() => vi.restoreAllMocks());

import { formatTime } from '../Scripts/ui.js';

const me = { id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false, readReceipts: true };
const sessions = [{ id: 's1', deviceLabel: 'Chrome', current: true, createdAt: '2026-11-01T08:00:00Z', lastSeenAt: '2026-11-26T08:00:00Z' }, { id: 's2', deviceLabel: 'Firefox', current: false, createdAt: '2026-11-02T08:00:00Z', lastSeenAt: '2026-11-25T08:00:00Z' }];

function nav(start: string) {
  let pop: () => void = () => undefined;
  const n = { at: start, pushed: [] as string[], replaced: [] as string[], path: () => n.at, push: (p: string) => { n.at = p; n.pushed.push(p); },
    replace: (p: string) => { n.at = p; n.replaced.push(p); }, onPop: (cb: () => void) => { pop = cb; }, back: (to: string) => { n.at = to; pop(); } };
  return n satisfies SettingsNav & { back(to: string): void };
}

function mount(at: string, over: Record<string, unknown> = {}, extra: { pusher?: Pusher; go?: (path: string) => void } = {}) {
  const api = fakeApi({ me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok(sessions)), blocks: vi.fn(async () => ok([])), pushState: vi.fn(async () => fail('unknown', 404)), ...over });
  const go = extra.go ?? vi.fn<(path: string) => void>();
  const n = nav(at);
  mountSettings(root, api, go, undefined, extra.pusher, n);
  return { api, go, nav: n };
}
const tap = async (selector: string) => { root.querySelector<HTMLElement>(selector)!.click(); await flush(); };
const click = (el: Element, init: MouseEventInit = {}) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
const submit = (selector: string) => { root.querySelector(selector)!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); };
const pane = () => root.querySelector('.settings-pane')!;

describe('opening a part', () => {
  it.each([{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }])('PLT-3: a click with %o is left to the browser, to open the link as it does', async (init) => {
    const { nav: n } = mount('/settings');
    await flush();
    const link = root.querySelector('[data-section-link="appearance"]')!;
    const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
    link.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(n.pushed).toEqual([]);
    expect(root.querySelector('.settings')!.getAttribute('data-open')).toBe('');
  });

  it('PLT-3: a plain click opens the part in place, with its address pushed first', async () => {
    const { nav: n } = mount('/settings');
    await flush();
    const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    root.querySelector('[data-section-link="appearance"]')!.dispatchEvent(e);
    await flush();
    expect(e.defaultPrevented).toBe(true);
    expect(n.pushed).toEqual(['/settings/appearance']);
    expect(root.querySelector('.settings')!.getAttribute('data-open')).toBe('appearance');
  });

  it('SET-1: a click on the part already open changes nothing', async () => {
    const { nav: n } = mount('/settings/appearance');
    await flush();
    click(root.querySelector('[data-section-link="appearance"]')!);
    await flush();
    expect(n.pushed).toEqual([]);
  });

  it('SET-1: the back arrow\'s click with a modifier is left to the browser; a plain one in a part opened by address shows the menu', async () => {
    const { nav: n } = mount('/settings/account');
    await flush();
    const back = pane().querySelector('a.ib')!;
    const modified = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true });
    back.dispatchEvent(modified);
    expect(modified.defaultPrevented).toBe(false);
    expect(n.replaced).toEqual([]);
    click(back); await flush();
    expect(n.replaced).toEqual(['/settings']);
    expect(root.querySelector('.settings')!.getAttribute('data-open')).toBe('');
  });

  it('SET-1: the back arrow of a part opened from the menu is one step back in the history, once', async () => {
    const { nav: n } = mount('/settings');
    await flush();
    click(root.querySelector('[data-section-link="privacy"]')!); await flush();
    const back = vi.spyOn(history, 'back').mockImplementation(() => { n.back('/settings'); });
    click(pane().querySelector('a.ib')!); await flush();
    expect(back).toHaveBeenCalledTimes(1);
    expect(root.querySelector('.settings')!.getAttribute('data-open')).toBe('');
    click(root.querySelector('[data-section-link="privacy"]')!); await flush();
    n.back('/settings'); await flush();
    click(root.querySelector('[data-section-link="privacy"]')!); await flush();
    click(pane().querySelector('a.ib')!); await flush();
    expect(back).toHaveBeenCalledTimes(2);
  });

  it('SET-3: a member at an owner\'s part gets the menu, with the address put right', async () => {
    const { nav: n } = mount('/settings/invites');
    await flush();
    expect(n.replaced).toEqual(['/settings']);
    expect(root.querySelector('.settings')!.getAttribute('data-open')).toBe('');
  });

  it('OWN-8: an owner at an owner\'s part stays there, and the counts under the rows are asked for; a member\'s are not', async () => {
    const owner = { ...me, isOwner: true, twoStep: true };
    const a = mount('/settings/invites', { me: vi.fn(async () => ok(owner)), invites: vi.fn(async () => ok([])), members: vi.fn(async () => ok([])) });
    await flush();
    expect(a.nav.replaced).toEqual([]);
    expect(a.api.members).toHaveBeenCalled();
    const b = mount('/settings');
    await flush();
    expect(b.api.members).not.toHaveBeenCalled();
  });

  it('ACC-17: a sign-in that is needed is asked for with the way back to this part; any other failure is said in the menu', async () => {
    const a = mount('/settings/account', { me: vi.fn(async () => fail('unauthorized', 401)) });
    await flush();
    expect(a.go).toHaveBeenCalledWith('/sign-in?next=' + encodeURIComponent('/settings/account'));
    const b = mount('/settings', { me: vi.fn(async () => fail('unauthorized', 401)) });
    await flush();
    expect(b.go).toHaveBeenCalledWith('/sign-in?next=' + encodeURIComponent('/settings'));
    const c = mount('/settings', { me: vi.fn(async () => fail('server', 500)) });
    await flush();
    expect(c.go).not.toHaveBeenCalled();
    expect(root.querySelector('.settings-menu [role="alert"]')).not.toBeNull();
  });

  it('OWN-8: the owner\'s sticker part is opened in place, and the pack asked for is the one in the address', async () => {
    const owner = { ...me, isOwner: true, twoStep: true };
    history.replaceState(null, '', '/settings/mystickers?pack=p7');
    mount('/settings/mystickers', { me: vi.fn(async () => ok(owner)), stickerPacks: vi.fn(async () => ok([{ id: 'p7', name: 'Bộ 7', mine: true, stickers: [] }])) });
    await flush();
    expect(root.querySelector('[data-part="mystickers"]')!.hasAttribute('hidden')).toBe(false);
    expect(root.querySelector<HTMLInputElement>('#pack-name')!.value).toBe('Bộ 7');
    history.replaceState(null, '', '/');
  });
});

describe('the parts not shown', () => {
  it('SET-2: what was typed in one part is still there after another has been opened', async () => {
    mount('/settings/account');
    await flush();
    const field = () => root.querySelector<HTMLInputElement>('#delete-confirm')!;
    field().value = 'mom';
    field().dispatchEvent(new Event('input', { bubbles: true }));
    await tap('[data-section-link="appearance"]');
    await tap('[data-section-link="account"]');
    expect(field().value).toBe('mom');
  });
});

describe('what the menu says under each part', () => {
  const row = (s: string) => text(root.querySelector(`[data-section-link="${s}"]`)!);

  it('SET-1: the sticker row counts the packs the person made, and says nothing until it knows', async () => {
    const packs = [{ id: 'a', mine: true }, { id: 'b', mine: false }, { id: 'c', mine: true }];
    mount('/settings', { stickerPacks: vi.fn(async () => ok(packs)) });
    await flush();
    expect(row('mystickers')).toContain(say.settings.stickersSummary(2));
    mount('/settings', { stickerPacks: vi.fn(async () => fail('server', 500)) });
    await flush();
    expect(row('mystickers')).not.toContain(say.settings.stickersSummary(0));
  });

  it('SET-1: the notifications row says "off" and "on" by what the server and the browser say', async () => {
    const pusher = { support: () => 'ok', permission: () => 'default', subscribe: vi.fn(), current: vi.fn(), unsubscribe: vi.fn(), clear: vi.fn() } as unknown as Pusher;
    mount('/settings', { pushState: vi.fn(async () => ok({ key: 'k', subscribed: true, level: 'words' })) }, { pusher });
    await flush();
    expect(row('notifications')).not.toContain(say.settings.pushSummaryNone);
    mount('/settings', { pushState: vi.fn(async () => ok({ key: 'k', subscribed: false, level: 'words' })) }, { pusher: { ...pusher, support: () => 'unsupported' } as Pusher });
    await flush();
    expect(row('notifications')).toContain(say.settings.pushSummaryNone);
  });

  it('SET-1: the storage row has its own words, and the appearance row names the scheme and the language', async () => {
    mount('/settings', { me: vi.fn(async () => ok({ ...me, isOwner: true, twoStep: true })), invites: vi.fn(async () => ok([])), members: vi.fn(async () => ok([])) });
    await flush();
    expect(row('storage')).toContain(say.settings.storageSummary);
    expect(row('appearance')).toContain('Tiếng Việt');
  });
});

describe('signing out and sessions', () => {
  it('ACC-1: signing out goes to sign-in, also when the server says the person is signed out already; any other refusal is said in the menu', async () => {
    const a = mount('/settings', { signOut: vi.fn(async () => ok(undefined)) });
    await flush(); await tap('[data-signout]');
    expect(a.go).toHaveBeenCalledWith('/sign-in');
    const b = mount('/settings', { signOut: vi.fn(async () => fail('unauthorized', 401)) });
    await flush(); await tap('[data-signout]');
    expect(b.go).toHaveBeenCalledWith('/sign-in');
    const c = mount('/settings', { signOut: vi.fn(async () => fail('server', 500)) });
    await flush(); await tap('[data-signout]');
    expect(c.go).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('ACC-8: ending another device\'s session asks the server and lists the devices again; a refusal is said', async () => {
    const endSession = vi.fn().mockResolvedValueOnce(fail('server', 500)).mockResolvedValueOnce(ok(undefined));
    const a = mount('/settings/account', { endSession });
    await flush();
    await tap('[data-session="s2"] button');
    fill(root, 'input[name="end-password"]', 'secret one');
    submit('form[data-end-session]'); await flush();
    expect(root.querySelector('[data-session="s2"] [role="alert"]')).not.toBeNull();
    const before = a.api.sessions.mock.calls.length;
    submit('form[data-end-session]'); await flush();
    expect(endSession).toHaveBeenLastCalledWith('s2', 'secret one');
    expect(a.api.sessions.mock.calls.length).toBe(before + 1);
  });

  it('ACC-10, UX-13: a new password is sent with the old one, the fields are emptied, the devices are listed again, and a refusal is said and keeps them', async () => {
    const changePassword = vi.fn().mockResolvedValueOnce(fail('wrong_password', 400)).mockResolvedValueOnce(ok(undefined));
    const a = mount('/settings/account', { changePassword });
    await flush();
    fill(root, '#current', 'old password 1'); fill(root, '#password', 'new password 22');
    submit('form[data-password]'); await flush();
    expect(text(root.querySelector('[role="alert"]')!)).toContain(errorText(fail('wrong_password')));
    expect(root.querySelector<HTMLInputElement>('#current')!.value).toBe('old password 1');
    expect(root.querySelector<HTMLInputElement>('#password')!.value).toBe('new password 22');
    expect(root.querySelector<HTMLButtonElement>('form[data-password] button[type="submit"]')!.disabled).toBe(false);
    const before = a.api.sessions.mock.calls.length;
    submit('form[data-password]'); await flush();
    expect(changePassword).toHaveBeenLastCalledWith('old password 1', 'new password 22');
    expect(root.querySelector<HTMLInputElement>('#current')!.value).toBe('');
    expect(root.querySelector<HTMLInputElement>('#password')!.value).toBe('');
    expect(text(root.querySelector('[data-password-status]')!)).toBe(say.settings.passwordChanged);
    expect(a.api.sessions.mock.calls.length).toBe(before + 1);
  });

  it('ACC-21: with two-step on, the password form asks for the 6-digit code and sends it, then empties it', async () => {
    const changePassword = vi.fn().mockResolvedValueOnce(fail('invalid_code', 400)).mockResolvedValueOnce(ok(undefined));
    mount('/settings/account', { changePassword, me: vi.fn(async () => ok({ ...me, twoStep: true })) });
    await flush();
    fill(root, '#current', 'old password 1'); fill(root, '#password', 'new password 22'); fill(root, '#password-code', '123456');
    submit('form[data-password]'); await flush();
    expect(text(root.querySelector('[role="alert"]')!)).toContain(errorText(fail('invalid_code')));
    expect(root.querySelector<HTMLInputElement>('#password-code')!.value).toBe('');   // a code is good once
    fill(root, '#password-code', '654321');
    submit('form[data-password]'); await flush();
    expect(changePassword).toHaveBeenLastCalledWith('old password 1', 'new password 22', '654321');
    expect(root.querySelector<HTMLInputElement>('#password-code')!.value).toBe('');
  });

  it('ACC-21: without two-step the password form asks for no code', async () => {
    mount('/settings/account');
    await flush();
    expect(root.querySelector('#password-code')).toBeNull();
  });

  it('ACC-8: each device says when it signed in', async () => {
    mount('/settings/account', { sessions: vi.fn(async () => ok([{ ...sessions[1], createdAt: '2026-11-20T08:00:00Z' }])) });
    await flush();
    expect(text(root.querySelector('[data-session="s2"]')!)).toContain(say.settings.signedInAt(formatTime('2026-11-20T08:00:00Z')));
  });

  it('UX-2: two submits of the new password in the same instant send one', async () => {
    const changePassword = vi.fn(() => new Promise<never>(() => {}));
    mount('/settings/account', { changePassword });
    await flush();
    fill(root, '#current', 'old password 1'); fill(root, '#password', 'new password 22');
    submit('form[data-password]'); submit('form[data-password]'); await flush();
    expect(changePassword).toHaveBeenCalledTimes(1);
  });

  it('ACC-22: both password fields show and hide together', async () => {
    mount('/settings/account');
    await flush();
    const types = () => [...root.querySelectorAll<HTMLInputElement>('form[data-password] input[autocomplete$="password"]')].map((i) => i.type);
    expect(types()).toEqual(['password', 'password']);
    root.querySelector<HTMLButtonElement>('form[data-password] .input .ib')!.click(); await flush();
    expect(types()).toEqual(['text', 'text']);
    root.querySelector<HTMLButtonElement>('form[data-password] .input .ib')!.click(); await flush();
    expect(types()).toEqual(['password', 'password']);
  });
});

describe('two-step sign-in', () => {
  const key = { key: 'ABCDEFGHIJKLMNOP', uri: 'otpauth://x', qr: '<svg></svg>' };

  it('ACC-10: turning two-step on lists the devices again, since the others were signed out', async () => {
    const a = mount('/settings/account', { twoStepNew: vi.fn(async () => ok(key)), twoStepOn: vi.fn(async () => ok({ backupCode: 'AAAABBBBCCCCDDDDEEEEFFF' })) });
    await flush();
    await tap('[data-two-step-start]');
    const before = a.api.sessions.mock.calls.length;
    fill(root, 'form[data-two-step="setup"] input[name="code"]', '123456'); fill(root, 'input[name="two-step-password"]', 'secret one');
    submit('form[data-two-step="setup"]'); await flush();
    expect(a.api.sessions.mock.calls.length).toBe(before + 1);
  });

  it('ACC-10: turning two-step off lists the devices again', async () => {
    const a = mount('/settings/account', { me: vi.fn(async () => ok({ ...me, twoStep: true })), twoStepOff: vi.fn(async () => ok(undefined)) });
    await flush();
    const before = a.api.sessions.mock.calls.length;
    fill(root, 'form[data-two-step="on"] input[name="code"]', '123456'); fill(root, 'input[name="two-step-password"]', 'secret one');
    await tap('[data-two-step-turn-off]');
    expect(a.api.sessions.mock.calls.length).toBe(before + 1);
  });

  // no requirement: what Enter does in a form with two acts
  it('does not turn two-step off when Enter submits the card that also makes a new backup code', async () => {
    const twoStepOff = vi.fn(async () => ok(undefined));
    mount('/settings/account', { me: vi.fn(async () => ok({ ...me, twoStep: true })), twoStepOff });
    await flush();
    fill(root, 'form[data-two-step="on"] input[name="code"]', '123456'); fill(root, 'input[name="two-step-password"]', 'secret one');
    submit('form[data-two-step="on"]'); await flush();
    expect(twoStepOff).not.toHaveBeenCalled();
    expect(root.querySelector('form[data-two-step="on"] button:not([type="button"])')).toBeNull();
  });

  it('ACC-11: a key that could not be made says why; one made shows in groups of four, and turning on sends the key, code and password', async () => {
    const twoStepNew = vi.fn().mockResolvedValueOnce(fail('server', 500)).mockResolvedValueOnce(ok(key));
    const twoStepOn = vi.fn().mockResolvedValueOnce(fail('invalid_code', 400)).mockResolvedValueOnce(ok({ backupCode: 'AAAABBBBCCCCDDDDEEEEFFF' }));
    mount('/settings/account', { twoStepNew, twoStepOn });
    await flush();
    await tap('[data-two-step-start]');
    expect(root.querySelector('[data-two-step-key]')).toBeNull();
    expect(root.querySelector('[data-part="account"] [role="alert"]')).not.toBeNull();
    await tap('[data-two-step-start]');
    expect(text(root.querySelector('[data-two-step-key]')!)).toBe('ABCD EFGH IJKL MNOP');
    fill(root, '#code', '123456'); fill(root, '#two-step-password', 'a long password');
    submit('form[data-two-step="setup"]'); await flush();
    expect(twoStepOn).toHaveBeenLastCalledWith('ABCDEFGHIJKLMNOP', '123456', 'a long password');
    expect(root.querySelector('[data-two-step-key]')).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>('#code')!.value).toBe('');
    fill(root, '#code', '123456'); submit('form[data-two-step="setup"]'); await flush();
    expect(root.querySelector('[data-two-step-key]')).toBeNull();
    expect(text(root.querySelector('[data-two-step-status]') ?? root)).toContain(say.settings.twoStepNowOn);
  });

  it('ACC-11: turning off sends the code and the password, and a wrong code leaves it on', async () => {
    const twoStepOff = vi.fn().mockResolvedValueOnce(fail('invalid_code', 400)).mockResolvedValueOnce(ok(undefined));
    mount('/settings/account', { me: vi.fn(async () => ok({ ...me, twoStep: true })), twoStepOff });
    await flush();
    fill(root, '#code', '000000'); fill(root, '#two-step-password', 'a long password');
    await tap('[data-two-step-turn-off]');
    expect(root.querySelector('[data-part="account"] [role="alert"]')).not.toBeNull();
    expect(root.querySelector('form[data-two-step="on"]')).not.toBeNull();
    fill(root, '#code', '123456'); await tap('[data-two-step-turn-off]');
    expect(twoStepOff).toHaveBeenLastCalledWith('123456', 'a long password');
    expect(root.querySelector('form[data-two-step="on"]')).toBeNull();
  });

  it('ACC-11: cancelling setting it up drops the key', async () => {
    mount('/settings/account', { twoStepNew: vi.fn(async () => ok(key)) });
    await flush();
    await tap('[data-two-step-start]');
    await tap('[data-two-step-cancel]');
    expect(root.querySelector('[data-two-step-key]')).toBeNull();
  });
});

describe('deleting the account', () => {
  const arm = async (over = {}) => {
    const a = mount('/settings/account', over);
    await flush();
    return a;
  };
  const type = (value: string) => fill(root, '#delete-confirm', value);
  const password = () => fill(root, 'input[name="delete-password"]', 'secret one');
  const button = () => root.querySelector<HTMLButtonElement>('[data-delete-button]')!;

  it('ACC-13: the button works only once the person\'s own Gom ID is typed; "@" and capitals are forgiven, other text is not', async () => {
    await arm();
    password();
    expect(button().disabled).toBe(true);
    for (const [typed, on] of [['mom', true], ['@Mom', true], ['  MOM ', true], ['mo', false], ['@@mom', false], ['mom2', false], ['', false]] as const) {
      type(typed); await flush();
      expect(button().disabled).toBe(!on);
    }
  });

  it('ACC-13: deleting sends what was typed, trimmed, and goes to sign-in; a refusal is said and the button comes on again', async () => {
    const deleteAccount = vi.fn().mockResolvedValueOnce(fail('server', 500)).mockResolvedValueOnce(ok(undefined));
    const a = await arm({ deleteAccount });
    type(' @mom '); password(); await flush();
    submit('form[data-delete-account]'); await flush();
    expect(deleteAccount).toHaveBeenLastCalledWith('@mom', 'secret one');
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(button().disabled).toBe(false);
    submit('form[data-delete-account]'); await flush();
    expect(a.go).toHaveBeenCalledWith('/sign-in');
  });

  it('ACC-13: the owner has no such card', async () => {
    mount('/settings/account', { me: vi.fn(async () => ok({ ...me, isOwner: true, twoStep: true })), invites: vi.fn(async () => ok([])), members: vi.fn(async () => ok([])) });
    await flush();
    expect(root.querySelector('[data-delete-zone]')).toBeNull();
  });
});

describe('notifications on this device', () => {
  const pushFake = (over: Partial<Pusher> = {}) => ({
    support: () => 'ok', permission: () => 'default', subscribe: vi.fn(async () => ({ endpoint: 'https://push.test/1', keys: { p256dh: 'p', auth: 'a' } })),
    current: vi.fn(async () => ({ endpoint: 'https://push.test/1', keys: { p256dh: 'p', auth: 'a' } })), unsubscribe: vi.fn(async () => undefined), clear: vi.fn(), ...over,
  }) as Pusher;
  const state = (subscribed: boolean, level = 'words') => vi.fn(async () => ok({ key: 'vapid', subscribed, level }));
  const open = async (api: Record<string, unknown>, pusher: Pusher) => { const m = mount('/settings/notifications', api, { pusher }); await flush(); return m; };
  const status = () => text(root.querySelector('[data-push-status]')!);
  const sw = () => root.querySelector<HTMLInputElement>('[data-push-switch]')!;
  const toggle = async (on: boolean) => { sw().checked = on; sw().dispatchEvent(new Event('change', { bubbles: true })); await flush(); };

  it('NOT-1: turning on asks the browser with the server\'s key, tells the server, and says so', async () => {
    const pusher = pushFake();
    const a = await open({ pushState: state(false), setPush: vi.fn(async () => ok(undefined)) }, pusher);
    await toggle(true);
    expect(pusher.subscribe).toHaveBeenCalledWith('vapid');
    expect(a.api.setPush).toHaveBeenCalledWith(expect.objectContaining({ endpoint: 'https://push.test/1' }), 'words');
    expect(status()).toBe(say.settings.pushTurnedOn);
    expect(sw().checked).toBe(true);
    expect(root.querySelector('[data-push-level]')).not.toBeNull();
  });

  it.each([['denied', say.settings.pushDenied], ['failed', say.settings.pushFailed]] as const)('UX-4: a browser that answers %s says so and tells the server nothing', async (answer, words) => {
    const pusher = pushFake({ subscribe: vi.fn(async () => answer) });
    const a = await open({ pushState: state(false) }, pusher);
    await toggle(true);
    expect(status()).toBe(words);
    expect(a.api.setPush).not.toHaveBeenCalled();
    expect(sw().disabled).toBe(false);
  });

  it('UX-14: the notification switch goes back when the server refuses to turn it on or off', async () => {
    const off = async () => fail('server', 500);
    await open({ pushState: state(false), setPush: vi.fn(off) }, pushFake());
    await toggle(true);
    expect(sw().checked).toBe(false);
    await open({ pushState: state(true), removePush: vi.fn(off) }, pushFake());
    await toggle(false);
    expect(sw().checked).toBe(true);
  });

  it('UX-14: the read-receipts switch goes back when the server refuses', async () => {
    mount('/settings/privacy', { setReceipts: vi.fn(async () => fail('server', 500)) });
    await flush();
    await tap('#receipts');
    expect(root.querySelector<HTMLInputElement>('#receipts')!.checked).toBe(true);
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('UX-4: a refusal of the server is said, and a signed-out one goes to sign-in with the switch off', async () => {
    const pusher = pushFake();
    await open({ pushState: state(false), setPush: vi.fn(async () => fail('server', 500)) }, pusher);
    await toggle(true);
    expect(status()).toBe(errorText(fail('server')));
    expect(sw().disabled).toBe(false);
    const b = await open({ pushState: state(false), setPush: vi.fn(async () => fail('unauthorized', 401)) }, pusher);
    await toggle(true);
    expect(b.go).toHaveBeenCalledWith('/sign-in?next=' + encodeURIComponent('/settings/notifications'));
    expect(sw().disabled).toBe(true);
  });

  it('NOT-1: turning off forgets the subscription in the browser and on the server, and says so; a refusal is said, a signed-out one goes to sign-in', async () => {
    const pusher = pushFake();
    const a = await open({ pushState: state(true), removePush: vi.fn(async () => ok(undefined)) }, pusher);
    await toggle(false);
    expect(pusher.unsubscribe).toHaveBeenCalled();
    expect(a.api.removePush).toHaveBeenCalledWith(expect.objectContaining({ endpoint: 'https://push.test/1' }));
    expect(status()).toBe(say.settings.pushTurnedOff);
    await open({ pushState: state(true), removePush: vi.fn(async () => fail('server', 500)) }, pusher);
    await toggle(false);
    expect(status()).toBe(errorText(fail('server')));
    const c = await open({ pushState: state(true), removePush: vi.fn(async () => fail('unauthorized', 401)) }, pusher);
    await toggle(false);
    expect(c.go).toHaveBeenCalled();
  });

  it('UX-14: switching notifications off keeps the subscription when the server cannot be told', async () => {
    const pusher = pushFake();
    await open({ pushState: state(true), removePush: vi.fn(async () => fail('network', 0)) }, pusher);
    await toggle(false);
    expect(sw().checked).toBe(true);
    expect(pusher.unsubscribe).not.toHaveBeenCalled();
  });

  it('NOT-2: the level is saved with the subscription, shown in a preview, and the "words" note shows only at that level', async () => {
    const pusher = pushFake();
    const a = await open({ pushState: state(true, 'words'), setPush: vi.fn(async () => ok(undefined)) }, pusher);
    expect(root.querySelector('[data-push-words-note]')).not.toBeNull();
    root.querySelector<HTMLInputElement>('input[name="push-level"][value="name"]')!.click(); await flush();
    expect(a.api.setPush).toHaveBeenCalledWith(expect.objectContaining({ endpoint: 'https://push.test/1' }), 'name');
    expect(status()).toBe(say.settings.saved);
    expect(root.querySelector('[data-push-words-note]')).toBeNull();
    expect(text(root.querySelector('[data-push-preview]')!)).toContain(say.settings.pushPreview.name[0]);
  });

  it('UX-14: a level cannot be saved for a subscription the browser has lost; the switch goes off and says so', async () => {
    const pusher = pushFake({ current: vi.fn(async () => null) });
    const a = await open({ pushState: state(true), setPush: vi.fn() }, pusher);
    root.querySelector<HTMLInputElement>('input[name="push-level"][value="nothing"]')!.click(); await flush();
    expect(a.api.setPush).not.toHaveBeenCalled();
    expect(status()).toBe(say.settings.pushGone);
    expect(sw().checked).toBe(false);
  });

  it('UX-4: a level refused is said, and a signed-out one goes to sign-in', async () => {
    const pusher = pushFake();
    await open({ pushState: state(true), setPush: vi.fn(async () => fail('server', 500)) }, pusher);
    root.querySelector<HTMLInputElement>('input[name="push-level"][value="name"]')!.click(); await flush();
    expect(status()).toBe(errorText(fail('server')));
    const b = await open({ pushState: state(true), setPush: vi.fn(async () => fail('unauthorized', 401)) }, pusher);
    root.querySelector<HTMLInputElement>('input[name="push-level"][value="name"]')!.click(); await flush();
    expect(b.go).toHaveBeenCalled();
  });

  it('NOT-15: a browser that blocks notifications, one that needs the Home Screen, and one that cannot, each say so with no switch', async () => {
    await open({ pushState: state(false) }, pushFake({ permission: () => 'denied' }));
    expect(root.querySelector('[data-push-blocked]')).not.toBeNull();
    expect(root.querySelector('[data-push-switch]')).toBeNull();
    await open({ pushState: state(false) }, pushFake({ support: () => 'needs-home-screen' }));
    expect(root.querySelector('[data-push-home]')).not.toBeNull();
    await open({ pushState: state(false) }, pushFake({ support: () => 'unsupported' }));
    expect(root.querySelector('[data-push-unsupported]')).not.toBeNull();
  });

  it('NOT-15: with no way to do notifications at all, the card says the device cannot and shows no switch', async () => {
    mount('/settings/notifications', { pushState: state(true) });
    await flush();
    expect(root.querySelector('[data-push-unsupported]')).not.toBeNull();
    expect(root.querySelector('[data-push-switch]')).toBeNull();
  });

  it('NOT-15: a device already subscribed and then blocked in the browser still shows its switch', async () => {
    await open({ pushState: state(true) }, pushFake({ permission: () => 'denied' }));
    expect(root.querySelector('[data-push-switch]')).not.toBeNull();
  });
});

describe('the backup code', () => {
  const code = 'AAAABBBBCCCCDDDDEEEEFFF';
  const shownCode = () => root.querySelector('[data-backup-code] code')?.textContent;
  const on = () => vi.fn(async () => ok({ ...me, twoStep: true }));
  beforeEach(() => sessionStorage.clear());

  it('ACC-29: turning two-step on shows it once, in fours, until Done', async () => {
    mount('/settings/account', { twoStepNew: vi.fn(async () => ok({ key: 'ABCDEFGHIJKLMNOP', uri: 'otpauth://x', qr: '<svg></svg>' })), twoStepOn: vi.fn(async () => ok({ backupCode: code })) });
    await flush();
    await tap('[data-two-step-start]');
    expect(root.querySelector('form[data-two-step="setup"] [data-use-backup]')).toBeNull();
    fill(root, 'form[data-two-step="setup"] input[name="code"]', '123456'); fill(root, 'input[name="two-step-password"]', 'secret one');
    submit('form[data-two-step="setup"]'); await flush();
    expect(shownCode()).toBe('AAAA BBBB CCCC DDDD EEEE FFF');
    await tap('[data-backup-done]');
    expect(root.querySelector('[data-backup-code]')).toBeNull();
  });

  it('ACC-29: a new one is made with the password and a code, and shown', async () => {
    const newBackupCode = vi.fn(async () => ok({ backupCode: code }));
    mount('/settings/account', { me: on(), newBackupCode });
    await flush();
    fill(root, 'form[data-two-step="on"] input[name="code"]', '123456'); fill(root, 'input[name="two-step-password"]', 'secret one');
    await tap('[data-new-backup]');
    expect(newBackupCode).toHaveBeenCalledWith('123456', 'secret one');
    expect(shownCode()).toBe('AAAA BBBB CCCC DDDD EEEE FFF');
  });

  it('ACC-29: the one that replaced a used code at sign-in is shown in Settings, and not kept', async () => {
    sessionStorage.setItem('gom.backup-code', code);
    mount('/settings/account', { me: on() });
    await flush();
    expect(shownCode()).toBe('AAAA BBBB CCCC DDDD EEEE FFF');
    expect(sessionStorage.getItem('gom.backup-code')).toBeNull();
  });

  it('ACC-29: a password changed with it shows the new one', async () => {
    mount('/settings/account', { me: on(), changePassword: vi.fn(async () => ok({ backupCode: code })) });
    await flush();
    fill(root, '#current', 'old password 1'); fill(root, '#password', 'new password 22'); fill(root, '#password-code', 'typed');
    submit('form[data-password]'); await flush();
    expect(shownCode()).toBe('AAAA BBBB CCCC DDDD EEEE FFF');
  });

  it('OWN-11: without two-step an owner part says to turn it on, and asks the server for nothing of the owner\'s', async () => {
    const a = mount('/settings/invites', { me: vi.fn(async () => ok({ ...me, isOwner: true })), invites: vi.fn(async () => ok([])) });
    await flush();
    expect(root.querySelector('[data-owner-needs-two-step] a')!.getAttribute('href')).toBe('/settings/account');
    expect(a.api.invites).not.toHaveBeenCalled();
  });
});

describe('after "Not me"', () => {
  it('ACC-26: the account part says why the person is there, once', async () => {
    sessionStorage.setItem('gom.not-me', '1');
    mount('/settings/account');
    await flush();

    expect(text(root.querySelector('[data-part="account"]')!)).toContain(say.accountNotices.ended);
    expect(sessionStorage.getItem('gom.not-me')).toBeNull();
  });
});
