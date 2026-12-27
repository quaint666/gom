import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../Scripts/api.js';
import { mountAdd } from '../Scripts/pages/add.js';
import { mountJoin } from '../Scripts/pages/join.js';
import { mountNewGroup } from '../Scripts/pages/newgroup.js';
import { mountReset } from '../Scripts/pages/reset.js';
import { mountSignIn } from '../Scripts/pages/signin.js';
import { mountSignUp } from '../Scripts/pages/signup.js';
import { mountWaiting } from '../Scripts/pages/waiting.js';
import { mountWelcome } from '../Scripts/pages/welcome.js';
import { say } from '../Scripts/say.js';
import { takeBackupCode } from '../Scripts/settings/backup.js';
import { errorText } from '../Scripts/text.js';
import { fail, fakeApi, fill, flush, ok, submit, text } from './helpers.js';

/**
 * The pages before and just after signing in, by what they must do (docs/requirements.md: ACC, INV, FRD, UX). Every title starts with the
 * requirement it shows. These are the cases view.test.tsx and the page tests leave open: a refusal in words, a signed-out visitor, a form
 * that comes back after a refusal, and what stays off while a page leaves.
 */

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });
afterEach(() => vi.restoreAllMocks());

const me = { id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false };
const tap = async (selector: string) => { root.querySelector<HTMLElement>(selector)!.click(); await flush(); };
const alert = () => root.querySelector('[role="alert"]');
const never = () => new Promise<never>(() => {});

describe('sign-in', () => {
  const api = (over = {}) => fakeApi({ signUpOpen: vi.fn(async () => ok({ open: false })), ...over });

  it('ACC-16: only a path on this site is followed after signing in', async () => {
    const go = vi.fn();
    for (const [next, to] of [['/c/abc?x=1', '/c/abc?x=1'], ['//evil.test', '/'], ['/\\evil', '/'], ['https://evil.test', '/'], ['/a b', '/'], [null, '/']] as const) {
      go.mockClear();
      mountSignIn(root, api({ signIn: vi.fn(async () => ok(undefined)) }), go, next);
      fill(root, '[name="gomId"]', 'mom'); fill(root, '[name="password"]', 'a long password'); submit(root); await flush();
      expect(go).toHaveBeenCalledWith(to);
    }
  });

  it('ACC-7: a refusal is said in words and does not tell which of the two was wrong', async () => {
    mountSignIn(root, api({ signIn: vi.fn(async () => fail('invalid_credentials', 401)) }), vi.fn());
    fill(root, '[name="gomId"]', 'nobody'); fill(root, '[name="password"]', 'wrong'); submit(root); await flush();
    expect(text(alert()!)).toContain(errorText(fail('invalid_credentials')));
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
  });

  it('ACC-11: a right password with a code asked for shows the code step, then sends the password again with the code', async () => {
    const signIn = vi.fn()
      .mockResolvedValueOnce(fail('code_required', 401))
      .mockResolvedValueOnce(fail('invalid_code', 401))
      .mockResolvedValueOnce(ok(undefined));
    const go = vi.fn();
    mountSignIn(root, api({ signIn }), go);
    fill(root, '[name="gomId"]', 'mom'); fill(root, '[name="password"]', 'a long password'); submit(root); await flush();
    expect(root.querySelector('[data-code-step]')).not.toBeNull();
    expect(alert()).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('#code'));
    fill(root, '#code', '000000'); submit(root); await flush();
    expect(signIn).toHaveBeenLastCalledWith('mom', 'a long password', '000000');
    expect(alert()).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>('#code')!.value).toBe('');
    expect(document.activeElement).toBe(root.querySelector('#code'));
    fill(root, '#code', '123456'); submit(root); await flush();
    expect(go).toHaveBeenCalledWith('/');
  });

  it('ACC-11: going back from the code step forgets the password and the code', async () => {
    mountSignIn(root, api({ signIn: vi.fn(async () => fail('code_required', 401)) }), vi.fn());
    fill(root, '[name="gomId"]', 'mom'); fill(root, '[name="password"]', 'a long password'); submit(root); await flush();
    await tap('[data-code-back]');
    expect(root.querySelector('[data-code-step]')).toBeNull();
    expect(root.querySelector<HTMLInputElement>('[name="password"]')!.value).toBe('');
    expect(root.querySelector<HTMLInputElement>('[name="gomId"]')!.value).toBe('mom');
    expect(alert()).toBeNull();
  });

  it('UX-1: the button stays off once the person is on their way', async () => {
    const signIn = vi.fn(async () => ok(undefined));
    mountSignIn(root, api({ signIn }), vi.fn());
    fill(root, '[name="gomId"]', 'mom'); fill(root, '[name="password"]', 'a long password'); submit(root); await flush();
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
  });

  it('ACC-22: the password shows and hides on the button, and "forgotten" opens its note and closes it again', async () => {
    mountSignIn(root, api(), vi.fn());
    const field = () => root.querySelector<HTMLInputElement>('[name="password"]')!;
    expect(field().type).toBe('password');
    await tap('.input .ib');
    expect(field().type).toBe('text');
    expect(root.querySelector('.input .ib')!.getAttribute('aria-pressed')).toBe('true');
    await tap('.input .ib');
    expect(field().type).toBe('password');
    expect(root.querySelector('[data-forgot]')!.getAttribute('aria-expanded')).toBe('false');
    await tap('[data-forgot]');
    expect(root.querySelector('[data-forgot]')!.getAttribute('aria-expanded')).toBe('true');
    expect(text(root)).toContain(say.account.forgotNote);
    await tap('[data-forgot]');
    expect(text(root)).not.toContain(say.account.forgotNote);
  });

  it('INV-7: the line below says invite only until the owner opens requests, then offers to ask', async () => {
    mountSignIn(root, api(), vi.fn()); await flush();
    expect(text(root.querySelector('[data-sign-in-foot]')!)).toBe(say.account.invitedOnly);
    expect(root.querySelector('[data-ask-to-join]')).toBeNull();
    mountSignIn(root, api({ signUpOpen: vi.fn(async () => ok({ open: true })) }), vi.fn()); await flush();
    expect(root.querySelector('[data-ask-to-join]')!.getAttribute('href')).toBe('/sign-up');
  });
});

describe('asking to join', () => {
  const fields = () => { fill(root, '[name="displayName"]', 'Lan'); fill(root, '[name="gomId"]', 'lan'); fill(root, '[name="password"]', 'a long password'); fill(root, '[name="note"]', 'em của chị Hoa'); };

  it('INV-7, UX-13: a refusal keeps what was typed with the button on again; a closed sign-up shows the closed page', async () => {
    const signUp = vi.fn(async () => fail('id_taken', 409));
    mountSignUp(root, fakeApi({ signUpOpen: vi.fn(async () => ok({ open: true })), signUp }), vi.fn()); await flush();
    fields(); submit(root); await flush();
    expect(text(alert()!)).toContain(errorText(fail('id_taken')));
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
    expect(['displayName', 'gomId', 'password', 'note'].map((n) => root.querySelector<HTMLInputElement>(`[name="${n}"]`)!.value)).toEqual(['Lan', 'lan', 'a long password', 'em của chị Hoa']);
    signUp.mockResolvedValueOnce(fail('sign_up_closed', 403));
    submit(root); await flush();
    expect(root.querySelector('[data-sign-up-closed]')).not.toBeNull();
  });

  it('UX-3: the page shows nothing but the gate until the server says whether it is open', async () => {
    mountSignUp(root, fakeApi({ signUpOpen: vi.fn(never) }), vi.fn());
    await flush();
    expect(root.querySelector('form')).toBeNull();
    expect(root.querySelector('[data-sign-up-closed]')).toBeNull();
    expect(root.querySelector('.gate')).not.toBeNull();
  });

  it('UX-2: two submits in the same instant send one request', async () => {
    const signUp = vi.fn(never);
    mountSignUp(root, fakeApi({ signUpOpen: vi.fn(async () => ok({ open: true })), signUp }), vi.fn()); await flush();
    fields();
    submit(root); submit(root); await flush();
    expect(signUp).toHaveBeenCalledTimes(1);
  });

  it('INV-7: a sent request leaves the page with the button off', async () => {
    const go = vi.fn();
    mountSignUp(root, fakeApi({ signUpOpen: vi.fn(async () => ok({ open: true })), signUp: vi.fn(async () => ok(undefined)) }), go); await flush();
    await tap('.input .ib');
    expect(root.querySelector<HTMLInputElement>('[name="password"]')!.type).toBe('text');
    fields(); submit(root); await flush();
    expect(go).toHaveBeenCalledWith('/');
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
  });
});

describe('an invite link and a reset link', () => {
  const invited = (over = {}) => fakeApi({ peekInvite: vi.fn(async () => ok({ invitedBy: 'Boss' })), ...over });
  const fillJoin = () => { fill(root, '[name="displayName"]', 'Lan'); fill(root, '[name="gomId"]', 'lan'); fill(root, '[name="password"]', 'a long password'); };

  it('INV-12: an invite link that does not work shows a page saying so with a way to sign in, also when it dies while the form is open', async () => {
    mountJoin(root, fakeApi({ peekInvite: vi.fn(async () => fail('invalid_link', 404)) }), vi.fn(), 'tok'); await flush();
    expect(text(root)).toContain(say.account.deadInvite);
    expect(root.querySelector('a[href="/sign-in"]')).not.toBeNull();
    mountJoin(root, invited({ join: vi.fn(async () => fail('invalid_link', 404)) }), vi.fn(), 'tok'); await flush();
    expect(root.querySelector('form')).not.toBeNull();
    fillJoin(); submit(root); await flush();
    expect(text(root)).toContain(say.account.deadInvite);
  });

  it('INV-11: a new account goes to the welcome page, with the group the invite put them in', async () => {
    const go = vi.fn();
    mountJoin(root, invited({ join: vi.fn(async () => ok({ group: 'g 1' })) }), go, 'tok'); await flush();
    fillJoin(); submit(root); await flush();
    expect(go).toHaveBeenCalledWith('/welcome?group=g%201');
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    go.mockClear();
    mountJoin(root, invited({ join: vi.fn(async () => ok({})) }), go, 'tok'); await flush();
    fillJoin(); submit(root); await flush();
    expect(go).toHaveBeenCalledWith('/welcome');
  });

  it('UX-4, UX-13: a refusal is said, what was typed stays and the button is on again; the page shows only the gate while it asks', async () => {
    mountJoin(root, fakeApi({ peekInvite: vi.fn(never) }), vi.fn(), 'tok'); await flush();
    expect(root.querySelector('form')).toBeNull();
    expect(root.querySelector('.gate')).not.toBeNull();
    mountJoin(root, invited({ join: vi.fn(async () => fail('id_taken', 409)) }), vi.fn(), 'tok'); await flush();
    fillJoin(); submit(root); await flush();
    expect(text(alert()!)).toContain(errorText(fail('id_taken')));
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
    expect(['displayName', 'gomId', 'password'].map((n) => root.querySelector<HTMLInputElement>(`[name="${n}"]`)!.value)).toEqual(['Lan', 'lan', 'a long password']);
  });

  it('UX-2: two submits in the same instant make one account, and the password toggle works', async () => {
    const join = vi.fn(never);
    mountJoin(root, invited({ join }), vi.fn(), 'tok'); await flush();
    await tap('.input .ib');
    expect(root.querySelector<HTMLInputElement>('[name="password"]')!.type).toBe('text');
    fillJoin(); submit(root); submit(root); await flush();
    expect(join).toHaveBeenCalledTimes(1);
  });

  it('ACC-9: a reset link that works asks for the new password for that ID, and goes home when it is saved', async () => {
    const go = vi.fn();
    const reset = vi.fn(async () => ok(undefined));
    mountReset(root, fakeApi({ peekReset: vi.fn(async () => ok({ gomId: 'lan' })), reset }), go, 'tok'); await flush();
    expect(text(root)).toContain('@lan');
    expect(root.querySelector('[name="username"]')!.getAttribute('tabindex')).toBe('-1');
    await tap('.input .ib');
    expect(root.querySelector<HTMLInputElement>('[name="password"]')!.type).toBe('text');
    fill(root, '[name="password"]', 'a new long password'); submit(root); submit(root); await flush();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledWith('tok', 'a new long password');
    expect(go).toHaveBeenCalledWith('/');
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
  });

  it('INV-12: a dead reset link, or one that dies as it is used, shows a page saying so with a way to sign in; any other refusal is said on the form', async () => {
    mountReset(root, fakeApi({ peekReset: vi.fn(async () => fail('invalid_link', 404)) }), vi.fn(), 'tok'); await flush();
    expect(text(root)).toContain(say.account.deadReset);
    expect(root.querySelector('a[href="/sign-in"]')).not.toBeNull();
    const reset = vi.fn(async () => fail('password_too_short', 400));
    mountReset(root, fakeApi({ peekReset: vi.fn(async () => ok({ gomId: 'lan' })), reset }), vi.fn(), 'tok'); await flush();
    fill(root, '[name="password"]', 'short'); submit(root); await flush();
    expect(text(alert()!)).toContain(errorText(fail('password_too_short')));
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
    reset.mockResolvedValueOnce(fail('invalid_link', 404));
    submit(root); await flush();
    expect(text(root)).toContain(say.account.deadReset);
  });

  it('UX-3: the page shows only the gate while the link is looked up', async () => {
    mountReset(root, fakeApi({ peekReset: vi.fn(never) }), vi.fn(), 'tok'); await flush();
    expect(root.querySelector('form')).toBeNull();
    expect(root.querySelector('.gate')).not.toBeNull();
  });
});

describe('an add-me link', () => {
  it('FRD-4: nothing is sent until the button is pressed, and then once, however often it is pressed', async () => {
    const askFriend = vi.fn(async () => ok({ status: 'sent' }));
    mountAdd(root, fakeApi({ me: vi.fn(async () => ok(me)), askFriend }), vi.fn(), 'lan'); await flush();
    expect(askFriend).not.toHaveBeenCalled();
    const button = root.querySelector<HTMLButtonElement>('[data-send]')!;
    button.click(); button.click(); await flush();
    expect(askFriend).toHaveBeenCalledTimes(1);
    expect(askFriend).toHaveBeenCalledWith('lan');
    expect(text(root.querySelector('[role="status"]')!)).toContain('lan');
    expect(root.querySelector('[data-send]')).toBeNull();
    expect(root.querySelector('a.btn.secondary')!.getAttribute('href')).toBe('/friends');
  });

  it('FRD-4: a signed-out visitor is sent to sign in and brought back to this link', async () => {
    const go = vi.fn();
    mountAdd(root, fakeApi({ me: vi.fn(async () => fail('unauthorized', 401)) }), go, 'lan b'); await flush();
    expect(go).toHaveBeenCalledWith('/sign-in?next=' + encodeURIComponent('/add/lan b'));
    expect(root.querySelector('[data-send]')).toBeNull();
  });

  it('UX-4: a server that cannot say who is signed in still shows the page, with the reason', async () => {
    mountAdd(root, fakeApi({ me: vi.fn(async () => fail('server', 500)) }), vi.fn(), 'lan'); await flush();
    expect(root.querySelector('[data-send]')).not.toBeNull();
    expect(alert()).not.toBeNull();
  });

  it('FRD-3: when they are friends already it says so, and a refusal is said with the button on again and the link home', async () => {
    mountAdd(root, fakeApi({ me: vi.fn(async () => ok(me)), askFriend: vi.fn(async () => ok({ status: 'friends' })) }), vi.fn(), 'lan'); await flush();
    await tap('[data-send]');
    expect(text(root.querySelector('[role="status"]')!)).toBe(say.friends.alreadyFriends('lan'));
    mountAdd(root, fakeApi({ me: vi.fn(async () => ok(me)), askFriend: vi.fn(async () => fail('you_blocked_them', 403)) }), vi.fn(), 'lan'); await flush();
    await tap('[data-send]');
    expect(text(alert()!)).toContain(errorText(fail('you_blocked_them')));
    expect(root.querySelector<HTMLButtonElement>('[data-send]')!.disabled).toBe(false);
    expect(root.querySelector('a.btn.secondary')!.getAttribute('href')).toBe('/');
    expect(root.querySelector('[role="status"]')).toBeNull();
  });
});

describe('the waiting page', () => {
  const waiting = (apiOver = {}, standing: 'pending' | 'refused' = 'pending') => {
    const go = vi.fn();
    let check: () => void = () => {};
    const api = fakeApi({ signOut: vi.fn(async () => ok(undefined)), ...apiOver });
    mountWaiting(root, api, go, { ...me, standing } as never, (c) => { check = c; });
    return { api, go, check: () => check() };
  };

  it('INV-11: when the owner has let the person in, checking goes to the welcome page and keeps the buttons off', async () => {
    const { go } = waiting({ me: vi.fn(async () => ok({ ...me, standing: 'member' })) });
    await tap('[data-check]');
    expect(go).toHaveBeenCalledWith('/welcome');
    expect(root.querySelector<HTMLButtonElement>('[data-check]')!.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-signout]')!.disabled).toBe(true);
  });

  it('ACC-18: still waiting says so and turns the buttons on again; refused meanwhile shows the refusal', async () => {
    const meFn = vi.fn().mockResolvedValueOnce(ok({ ...me, standing: 'pending' })).mockResolvedValueOnce(ok({ ...me, standing: 'refused' }));
    waiting({ me: meFn });
    await tap('[data-check]');
    expect(text(root.querySelector('[data-waiting-status]')!)).toBe(say.waiting.stillWaiting);
    expect(root.querySelector<HTMLButtonElement>('[data-check]')!.disabled).toBe(false);
    await tap('[data-check]');
    expect(root.querySelector('[data-waiting="refused"]')).not.toBeNull();
    expect(root.querySelector('[data-withdraw]')).not.toBeNull();
  });

  it('ACC-17: a signed-out visitor is sent to sign in; any other failure is said and the buttons come on again', async () => {
    const a = waiting({ me: vi.fn(async () => fail('unauthorized', 401)) });
    await tap('[data-check]');
    expect(a.go).toHaveBeenCalledWith('/sign-in');
    const b = waiting({ me: vi.fn(async () => fail('server', 500)) });
    await tap('[data-check]');
    expect(b.go).not.toHaveBeenCalled();
    expect(alert()).not.toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-check]')!.disabled).toBe(false);
  });

  it('ACC-18: the page checks again when it is shown, by the function it handed over', async () => {
    const meFn = vi.fn(async () => ok({ ...me, standing: 'member' }));
    const { check, go } = waiting({ me: meFn });
    check(); await flush();
    expect(meFn).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledWith('/welcome');
  });

  it('ACC-18: taking the request back asks first, and leaves for sign-in with the buttons off; a refusal is said and the button comes on', async () => {
    const withdrawSignUp = vi.fn().mockResolvedValueOnce(fail('server', 500)).mockResolvedValueOnce(ok(undefined));
    const { go } = waiting({ withdrawSignUp }, 'refused');
    await tap('[data-withdraw]');
    expect(withdrawSignUp).not.toHaveBeenCalled();
    await tap('[data-withdraw-no]');
    expect(root.querySelector('[data-withdraw-yes]')).toBeNull();
    await tap('[data-withdraw]');
    await tap('[data-withdraw-yes]');
    expect(alert()).not.toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-withdraw-yes]')!.disabled).toBe(false);
    await tap('[data-withdraw-yes]');
    expect(go).toHaveBeenCalledWith('/sign-in');
    expect(root.querySelector<HTMLButtonElement>('[data-withdraw-yes]')!.disabled).toBe(true);
  });

  it('UX-1: signing out goes to sign-in and the buttons stay off', async () => {
    const { go, api } = waiting();
    await tap('[data-signout]');
    expect(api.signOut).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledWith('/sign-in');
    expect(root.querySelector<HTMLButtonElement>('[data-signout]')!.disabled).toBe(true);
  });
});

describe('the welcome page', () => {
  const group = (id: string, title: string | null = 'Nhà') => ({ id, kind: 'group', title });
  const welcome = async (conversations: unknown[], opts: { group?: string | null; source?: string; linux?: boolean; me?: unknown } = {}) => {
    const go = vi.fn();
    mountWelcome(root, fakeApi({ me: vi.fn(async () => opts.me ?? ok(me)), conversations: vi.fn(async () => ok(conversations)) }), go, opts.group ?? null, opts.source ?? '', opts.linux ?? false);
    await flush();
    return go;
  };

  it('INV-11: says the invite-only and own-server points, and starts the app; a name it does not know gets a title without one', async () => {
    const go = await welcome([]);
    expect(root.querySelector('[data-welcome="invite-only"]')).not.toBeNull();
    expect(root.querySelector('[data-welcome="own-server"]')).not.toBeNull();
    expect(root.querySelector('[data-welcome="group"]')).toBeNull();
    expect(text(root.querySelector('h1')!)).toBe(say.welcome.title('Mẹ'));
    await tap('[data-welcome-start]');
    expect(go).toHaveBeenCalledWith('/');
    await tap('[data-welcome-picture]');
    expect(go).toHaveBeenCalledWith('/settings/profile');
  });

  it('INV-11: names the group the invite put them in, and the way in opens it', async () => {
    const go = await welcome([group('g1', 'Nhà'), group('g2', 'Xóm')], { group: 'g2' });
    expect(text(root.querySelector('[data-welcome="group"]')!)).toContain('Xóm');
    await tap('[data-welcome-group]');
    expect(go).toHaveBeenCalledWith('/c/g2');
  });

  it('INV-11: with no group named, the one group they are in is the one; with several, none; one that is gone shows none; an untitled one still shows', async () => {
    await welcome([group('g1', 'Nhà')]);
    expect(root.querySelector('[data-welcome="group"]')).not.toBeNull();
    await welcome([group('g1'), group('g2')]);
    expect(root.querySelector('[data-welcome="group"]')).toBeNull();
    await welcome([group('g1')], { group: 'gone' });
    expect(root.querySelector('[data-welcome="group"]')).toBeNull();
    await welcome([group('g1', null)]);
    expect(text(root.querySelector('[data-welcome="group"]')!)).toContain('…');
  });

  it('ACC-17: a signed-out visitor is sent to sign in; a server failure is said and the page stays', async () => {
    const go = await welcome([], { me: fail('unauthorized', 401) });
    expect(go).toHaveBeenCalledWith('/sign-in');
    await welcome([], { me: fail('server', 500) });
    expect(alert()).not.toBeNull();
    expect(text(root.querySelector('h1')!)).toBe(say.welcome.titleNoName);
  });

  it('PLT-29: the link to the source and the Linux app show only when there is a source, the app one only on Linux', async () => {
    await welcome([], { source: '' , linux: true });
    expect(root.querySelector('[data-source-link]')).toBeNull();
    expect(root.querySelector('[data-welcome-linux]')).toBeNull();
    await welcome([], { source: 'https://git.test/gom', linux: false });
    expect(root.querySelector('[data-source-link]')!.getAttribute('href')).toBe('https://git.test/gom');
    expect(root.querySelector('[data-welcome-linux]')).toBeNull();
    await welcome([], { source: 'https://git.test/gom', linux: true });
    expect(root.querySelector('[data-welcome-linux]')).not.toBeNull();
  });
});

describe('making a group', () => {
  const friends = [{ gomId: 'an', displayName: 'An' }, { gomId: 'bo', displayName: 'Bố' }];
  const make = async (over = {}, withFriend: string | null = null) => {
    const go = vi.fn();
    const api = fakeApi({ me: vi.fn(async () => ok(me)), friends: vi.fn(async () => ok({ friends, incoming: [], outgoing: [] })), ...over });
    mountNewGroup(root, api, go, withFriend);
    await flush();
    return { go, api };
  };
  const pickOne = async (gomId: string) => { root.querySelector<HTMLInputElement>(`input[type="checkbox"][value="${gomId}"]`)!.click(); await flush(); };

  it('GRP-1: a group needs a name and at least one friend, each said in words, and nothing is sent', async () => {
    const { api } = await make();
    submit(root); await flush();
    expect(text(alert()!)).toContain(errorText(fail('invalid_title')));
    fill(root, '[name="title"]', '   '); submit(root); await flush();
    expect(text(alert()!)).toContain(errorText(fail('invalid_title')));
    fill(root, '[name="title"]', 'Nhà'); submit(root); await flush();
    expect(text(alert()!)).toContain(errorText(fail('no_members')));
    expect(api.createGroup).not.toHaveBeenCalled();
  });

  it('GRP-1: the group is made with the name trimmed and the friends ticked, then opened with the button off; ticking twice takes one off, and the count shows', async () => {
    const createGroup = vi.fn(async () => ok({ id: 'g9' }));
    const { go } = await make({ createGroup });
    expect(root.querySelector('[data-picked]')).toBeNull();
    await pickOne('an'); await pickOne('bo');
    expect(text(root.querySelector('[data-picked]')!)).toBe('2');
    await pickOne('an');
    expect(text(root.querySelector('[data-picked]')!)).toBe('1');
    fill(root, '[name="title"]', '  Nhà  '); submit(root); await flush();
    expect(createGroup).toHaveBeenCalledWith('Nhà', ['bo']);
    expect(go).toHaveBeenCalledWith('/c/g9');
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
  });

  it('UX-2: two submits in the same instant make one group', async () => {
    const createGroup = vi.fn(never);
    await make({ createGroup }, 'an');
    fill(root, '[name="title"]', 'Nhà'); submit(root); submit(root); await flush();
    expect(createGroup).toHaveBeenCalledTimes(1);
  });

  it('UX-4, UX-13: a refusal is said, what was typed and ticked stays, and the button is on again', async () => {
    await make({ createGroup: vi.fn(async () => fail('group_too_big', 400)) }, 'an');
    fill(root, '[name="title"]', 'Nhà'); submit(root); await flush();
    expect(text(alert()!)).toContain(errorText(fail('group_too_big')));
    expect(root.querySelector<HTMLInputElement>('[name="title"]')!.value).toBe('Nhà');
    expect(root.querySelector<HTMLInputElement>('input[value="an"]')!.checked).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
  });

  it('GRP-18: the friends can be searched, and when none matches it says so', async () => {
    await make();
    const find = (v: string) => fill(root, '[name="find"]', v);
    find('bo'); await flush();
    expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
    expect(root.querySelector('[data-no-match]')).toBeNull();
    find('zzz'); await flush();
    expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(root.querySelector('[data-no-match]')).not.toBeNull();
  });

  it('GRP-18: with no friends it says so and offers to add some; a signed-out visitor is sent to sign in; a failure is said', async () => {
    await make({ friends: vi.fn(async () => ok({ friends: [], incoming: [], outgoing: [] })) });
    expect(root.querySelector('form')).toBeNull();
    expect(root.querySelector('a[href="/friends"]')).not.toBeNull();
    const { go } = await make({ me: vi.fn(async () => fail('unauthorized', 401)) });
    expect(go).toHaveBeenCalledWith('/sign-in');
    const sick = await make({ me: vi.fn(async () => fail('server', 500)) });
    expect(sick.go).not.toHaveBeenCalled();
    expect(alert()).not.toBeNull();
    await make({ friends: vi.fn(async () => fail('server', 500)) });
    expect(alert()).not.toBeNull();
    expect(root.querySelector('form')).toBeNull();
  });
});


describe('the backup code at the doors', () => {
  const code = 'AAAABBBBCCCCDDDDEEEEFFF';
  beforeEach(() => sessionStorage.clear());

  it('ACC-29: the code step swaps to a field for it; what it is replaced with is kept for Settings, where the person lands', async () => {
    const signIn = vi.fn().mockResolvedValueOnce(fail('code_required', 401)).mockResolvedValueOnce(ok({ backupCode: code }));
    const go = vi.fn();
    mountSignIn(root, { signIn, signUpOpen: vi.fn(async () => ok({ open: false })) } as unknown as Api, go, '/c/abc');
    await flush();
    fill(root, '[name="gomId"]', 'mom'); fill(root, '[name="password"]', 'secret one');
    submit(root); await flush();
    root.querySelector<HTMLButtonElement>('[data-use-backup]')!.click(); await flush();
    expect(root.querySelector('#code')!.getAttribute('inputmode')).toBeNull();
    fill(root, '#code', 'AAAA-BBBB');
    submit(root); await flush();
    expect(signIn).toHaveBeenLastCalledWith('mom', 'secret one', 'AAAA-BBBB');
    expect(go).toHaveBeenCalledWith('/settings/account');
    expect(sessionStorage.getItem('gom.backup-code')).toBe(code);
  });

  it('ACC-23: a reset that keeps two-step asks for a code and sends it', async () => {
    const reset = vi.fn(async () => ok({}));
    mountReset(root, { peekReset: vi.fn(async () => ok({ gomId: 'mom', twoStep: true })), reset } as unknown as Api, vi.fn(), 'TOK');
    await flush();
    fill(root, 'input[autocomplete="new-password"]', 'new password 22'); fill(root, '#code', '123456');
    submit(root); await flush();
    expect(reset).toHaveBeenCalledWith('TOK', 'new password 22', '123456');
  });
});

describe('what waits for the next page', () => {
  beforeEach(() => sessionStorage.clear());

  it('ACC-29: a reset that used up the backup code leads to the new one, which is read once', async () => {
    const go = vi.fn();
    const reset = vi.fn(async () => ok({ backupCode: 'AAAABBBBCCCCDDDDEEEEFFF' }));
    mountReset(root, { peekReset: vi.fn(async () => ok({ gomId: 'mom', twoStep: false })), reset } as unknown as Api, go, 'TOK');
    await flush();
    fill(root, 'input[autocomplete="new-password"]', 'new password 22'); submit(root); await flush();
    expect(go).toHaveBeenCalledWith('/settings/account');
    expect(takeBackupCode()).toBe('AAAABBBBCCCCDDDDEEEEFFF');
    expect(takeBackupCode()).toBeNull();
  });

  // no requirement: the form is the page's own, the browser must not send it
  it('signing up sends the form from the page, not by the browser', async () => {
    mountSignUp(root, fakeApi({ signUpOpen: vi.fn(async () => ok({ open: true })) }), vi.fn()); await flush();
    const event = new Event('submit', { bubbles: true, cancelable: true });
    root.querySelector('form')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

