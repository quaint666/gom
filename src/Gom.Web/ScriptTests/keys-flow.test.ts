import { describe, expect, it } from 'vitest';
import type { Result } from '../Scripts/api.js';
import { beginReplaceKey, beginSetup, beginStartOver, checkKey, discard, keyState, restore, type KeyDeps, type KeyState } from '../Scripts/keys/flow.js';
import { browser, no, ok, on, server, set, user } from './keys-fake.js';

async function startOver(deps: KeyDeps) {
  const over = await beginStartOver(deps, user);
  if (!('finish' in over)) throw new Error(over.error);
  return over;
}

describe('the keys on a device', () => {
  it('E2E-13: a person without keys sets them up, and is then ready', async () => {
    const s = server();
    const me = on(s);
    expect(await keyState(me, user)).toBe('setup');
    expect((await beginSetup(me, user).finish()).ok).toBe(true);
    expect(await keyState(me, user)).toBe('ready');
  });

  it('E2E-14: a second device asks for the recovery key, and the right one gives it the keys', async () => {
    const s = server();
    const { recoveryKey } = await set(s);
    const second = on(s);
    expect(await keyState(second, user)).toBe('enter');
    expect(await restore(second, user, recoveryKey.toLowerCase())).toBe('done');
    expect(await keyState(second, user)).toBe('ready');
    expect(s.devices.size).toBe(2);
  });

  it('E2E-14: a wrong recovery key sends nothing and keeps nothing', async () => {
    const s = server();
    await set(s);
    const second = on(s);
    const before = s.sent.length;
    expect(await restore(second, user, Array(16).fill('0000').join('-'))).toBe('wrong');
    expect(await restore(second, user, 'not a key')).toBe('wrong');
    expect(s.sent).toHaveLength(before);
    expect(second.kept.size).toBe(0);
  });

  it('E2E-14: two devices setting up at once: the second is asked for the recovery key and makes no second account key', async () => {
    const s = server();
    const [a, b] = [on(s), on(s)];
    const [one, two] = [beginSetup(a, user), beginSetup(b, user)];
    expect((await one.finish()).ok).toBe(true);
    const account = s.accountKey;
    expect(await two.finish()).toMatchObject({ ok: false, error: 'keys_exist' });
    expect(s.accountKey).toBe(account);
  });

  it('E2E-24: a setup that was not taken is still said after a reload, until acknowledged', async () => {
    const s = server();
    const [a, b] = [on(s), on(s)];
    const [one, two] = [beginSetup(a, user), beginSetup(b, user)];
    await one.finish();
    await two.finish();
    expect(await keyState(b, user)).toBe('unused');
    expect(await keyState(b, user)).toBe('unused');
    await discard(b, user);
    expect(b.kept.size).toBe(0);
    expect(await keyState(b, user)).toBe('enter');
  });

  it('E2E-14: an answer lost on the way is sent again byte for byte, after a reload too', async () => {
    const s = server();
    const me = on(s);
    s.loseAnswer();
    expect((await beginSetup(me, user).finish()).ok).toBe(false);
    expect(await keyState(me, user)).toBe('ready');
    const [a, b] = s.sent.filter((x) => x.call === 'setUp');
    expect(b!.body).toEqual(a!.body);
  });

  it('E2E-14: the same when the network was down: the same keys go, not new ones', async () => {
    const s = server();
    const me = on(s);
    const setup = beginSetup(me, user);
    s.goDown(true);
    expect((await setup.finish()).ok).toBe(false);
    s.goDown(false);
    expect((await setup.finish()).ok).toBe(true);
    const [a, b] = s.sent.filter((x) => x.call === 'setUp');
    expect(b!.body).toEqual(a!.body);
  });

  it('E2E-14: a browser whose storage was cleared asks for the recovery key, not a fresh setup', async () => {
    const s = server();
    const { first } = await set(s);
    first.kept.clear();
    expect(await keyState(first, user)).toBe('enter');
  });

  // no requirement: with no answer from the server nothing is decided, and nothing kept is thrown away
  it('decides nothing when the server cannot be asked', async () => {
    const s = server();
    const { first } = await set(s);
    s.goDown(true);
    expect(await keyState(first, user)).toMatchObject({ ok: false, error: 'network' });
    expect(first.kept.size).toBe(1);
  });

  // no requirement: said in words by the screen (the plan's Review Focus 5)
  it('says when this browser cannot store keys', async () => {
    const s = server();
    const me: KeyDeps = { api: s.api, store: { load: () => Promise.reject(new Error('no IndexedDB')), save: () => Promise.reject(new Error('no')), wipe: () => Promise.resolve(), wipeOthers: () => Promise.resolve() } };
    expect(await keyState(me, user)).toBe('unavailable');
  });

  it('E2E-15: a removed device wipes its keys and asks for the recovery key', async () => {
    const s = server();
    const { first } = await set(s);
    for (const d of s.devices.values()) d.removed = true;
    expect(await keyState(first, user)).toBe('enter');
    expect(first.kept.size).toBe(0);
  });

  it('E2E-15: after signing in again the device takes this session, so ending it removes the device', async () => {
    const s = server();
    const { first } = await set(s);
    for (const d of s.devices.values()) d.bound = false;
    expect(await keyState(first, user)).toBe('ready');
    expect([...s.devices.values()].every((d) => d.bound)).toBe(true);
  });

  it('E2E-16: starting over needs the password, replaces the keys, and leaves the old devices to ask again', async () => {
    const s = server();
    const { first } = await set(s);
    const lost = on(s);
    const over = await startOver(lost);
    expect(await over.finish('wrong')).toMatchObject({ ok: false, error: 'wrong_password' });
    expect(lost.kept.size).toBe(0);
    expect((await over.finish('right')).ok).toBe(true);
    expect(await keyState(lost, user)).toBe('ready');
    expect(await keyState(first, user)).toBe('enter');
  });

  it('E2E-17: a typed key can be checked without changing anything', async () => {
    const s = server();
    const { first, recoveryKey } = await set(s);
    const before = s.sent.length;
    expect(await checkKey(first, user, recoveryKey)).toBe(true);
    expect(await checkKey(first, user, Array(16).fill('0000').join('-'))).toBe(false);
    expect(s.sent).toHaveLength(before);
  });

  it('E2E-17: a new recovery key needs the password, and the old one then opens nothing', async () => {
    const s = server();
    const { first, recoveryKey } = await set(s);
    const replace = await beginReplaceKey(first, user);
    if (!('finish' in replace)) throw new Error('no keys here');
    expect(await replace.finish('wrong')).toMatchObject({ ok: false, error: 'wrong_password' });
    expect(await checkKey(first, user, recoveryKey)).toBe(true);
    expect((await replace.finish('right')).ok).toBe(true);
    expect(await checkKey(first, user, recoveryKey)).toBe(false);
    expect(await checkKey(first, user, replace.recoveryKey)).toBe(true);
    expect(await restore(on(s), user, replace.recoveryKey)).toBe('done');
  });

  it('E2E-18: nothing sent holds the recovery key, the backup key or a private key', async () => {
    const s = server();
    const { first, recoveryKey } = await set(s);
    await restore(on(s), user, recoveryKey);
    const replace = await beginReplaceKey(first, user);
    if ('finish' in replace) await replace.finish('right');
    const { identity } = first.kept.get(user)!;
    const lost = on(s);
    const over = await startOver(lost);
    expect((await over.finish('right')).ok).toBe(true);
    const fresh = lost.kept.get(user)!.identity;
    const everything = JSON.stringify(s.sent);
    const forms = (b: Uint8Array) => [btoa(String.fromCharCode(...b)), [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), JSON.stringify([...b]).slice(1, -1)];
    for (const { accountSecret, deviceSecret, backupKey } of [identity, fresh])
      for (const secret of [accountSecret, deviceSecret, backupKey]) for (const form of forms(secret)) expect(everything).not.toContain(form);
    for (const key of [recoveryKey, over.recoveryKey]) {
      expect(everything).not.toContain(key);
      expect(everything).not.toContain(key.replaceAll('-', ''));
    }
  });

  it('E2E-17: a device whose keys were replaced elsewhere cannot make a new recovery key, and breaks nothing', async () => {
    const s = server();
    const { first } = await set(s);
    const other = on(s);
    const over = await startOver(other);
    expect((await over.finish('right')).ok).toBe(true);
    const sent = s.sent.length;
    expect(await beginReplaceKey(first, user)).toMatchObject({ ok: false, error: 'keys_changed' });
    expect(s.sent).toHaveLength(sent);
    expect(await checkKey(other, user, over.recoveryKey)).toBe(true);
  });

  it('E2E-17: keys replaced between showing the new key and sending it are refused', async () => {
    const s = server();
    const { first } = await set(s);
    const replace = await beginReplaceKey(first, user);
    if (!('finish' in replace)) throw new Error('no keys here');
    const over = await startOver(on(s));
    await over.finish('right');
    expect(await replace.finish('right')).toMatchObject({ ok: false, error: 'keys_changed' });
    expect(await checkKey(first, user, over.recoveryKey)).toBe(true);
  });

  it('E2E-17: a new key whose answer was lost succeeds when sent again', async () => {
    const s = server();
    const { first } = await set(s);
    const replace = await beginReplaceKey(first, user);
    if (!('finish' in replace)) throw new Error('no keys here');
    s.loseAnswer();
    expect((await replace.finish('right')).ok).toBe(false);
    expect((await replace.finish('right')).ok).toBe(true);
    expect(await checkKey(first, user, replace.recoveryKey)).toBe(true);
  });

  it('E2E-14: two tabs of one browser setting up: the second leaves the first\'s keys alone', async () => {
    const s = server();
    const shared = browser();
    const [a, b] = [on(s, shared), on(s, shared)];
    const [one, two] = [beginSetup(a, user), beginSetup(b, user)];
    expect((await one.finish()).ok).toBe(true);
    expect(await two.finish()).toMatchObject({ ok: false, error: 'keys_exist' });
    await discard(b, user);
    expect(await keyState(b, user)).toBe('ready');
  });

  it('E2E-14: a server that offers another account key than the backup\'s own is refused', async () => {
    const s = server();
    const { recoveryKey } = await set(s);
    s.tamper(btoa('x'.repeat(32)));
    const second = on(s);
    expect(await restore(second, user, recoveryKey)).toMatchObject({ ok: false, error: 'keys_changed' });
    expect(second.kept.size).toBe(0);
  });

  // no requirement: a store that cannot be written is said, not left hanging
  it('says when this browser cannot write keys, before showing a recovery key', async () => {
    const s = server();
    const me: KeyDeps = { api: s.api, store: { load: () => Promise.resolve(null), save: () => Promise.reject(new Error('full')), wipe: () => Promise.reject(new Error('full')), wipeOthers: () => Promise.resolve() } };
    expect(await keyState(me, user)).toBe('unavailable');
  });

  it('E2E-16: of two starting over from the same keys, the second is refused and the first\'s stay', async () => {
    const s = server();
    await set(s);
    const [a, b] = [on(s), on(s)];
    const [one, two] = [await startOver(a), await startOver(b)];
    expect((await one.finish('right')).ok).toBe(true);
    expect(await two.finish('right')).toMatchObject({ ok: false, error: 'keys_changed' });
    expect(b.kept.size).toBe(0);
    expect(await keyState(a, user)).toBe('ready');
  });

  it('E2E-25: a server that has lost the keys does not make a device throw its own away', async () => {
    const s = server();
    const { first } = await set(s);
    const mine = first.kept.get(user)!.identity;
    s.forget();
    expect(await keyState(first, user)).toBe('setup');
    expect(first.kept.get(user)!.identity).toEqual(mine);
    const setup = beginSetup(first, user);
    s.goDown(true);
    await setup.finish();
    expect(first.kept.get(user)!.old).toEqual(mine);
    s.goDown(false);
    expect((await setup.finish()).ok).toBe(true);
    expect(first.kept.get(user)!.old).toBeUndefined();
    expect(await keyState(first, user)).toBe('ready');
  });

  it('E2E-25: keys replaced elsewhere are kept, unused, until the new ones are typed in', async () => {
    const s = server();
    const { first } = await set(s);
    const mine = first.kept.get(user)!.identity;
    const over = await startOver(on(s));
    await over.finish('right');
    expect(await keyState(first, user)).toBe('enter');
    expect(first.kept.get(user)!.identity).toEqual(mine);
    expect(await beginReplaceKey(first, user)).toMatchObject({ ok: false, error: 'keys_changed' });
    expect(await restore(first, user, over.recoveryKey)).toBe('done');
    expect(first.kept.get(user)!.identity.accountSecret).not.toEqual(mine.accountSecret);
  });

  it('E2E-25: a setup not taken, made over keys that were set aside, leaves those still set aside once acknowledged', async () => {
    const s = server();
    const { first } = await set(s);
    const mine = first.kept.get(user)!.identity;
    s.forget();
    expect(await keyState(first, user)).toBe('setup');
    const setup = beginSetup(first, user);
    s.goDown(true);
    await setup.finish();
    s.goDown(false);
    await discard(first, user);
    expect(first.kept.get(user)).toEqual({ userId: user, identity: mine, aside: true });
  });

  it('E2E-24: acknowledging a replacement that was not taken forgets its keys and keeps the device’s own', async () => {
    const s = server();
    const { first } = await set(s);
    const mine = first.kept.get(user)!;
    await first.store.save({ ...mine, next: { ...mine.identity, deviceId: 'made-to-replace' } });
    await discard(first, user);
    expect(first.kept.get(user)).toEqual(mine);
  });

  // no requirement: what a missing answer does
  it('with a replacement’s answer lost and the server not reachable, nothing is decided and both sets stay', async () => {
    const s = server();
    const { first } = await set(s);
    const mine = first.kept.get(user)!;
    await first.store.save({ ...mine, next: { ...mine.identity, deviceId: 'made-to-replace' } });
    s.goDown(true);
    expect(await keyState(first, user)).toMatchObject({ ok: false, error: 'network' });
    expect(first.kept.get(user)!.next).toBeDefined();
    expect(first.kept.get(user)!.identity).toEqual(mine.identity);
  });

  it('E2E-26: opening for one person wipes every other person\'s keys', async () => {
    const s = server();
    const { first } = await set(s);
    first.kept.set('someone-else', { userId: 'someone-else', identity: first.kept.get(user)!.identity });
    await keyState(first, user);
    expect([...first.kept.keys()]).toEqual([user]);
  });
});

describe('how a device stands with what the server holds', () => {
  it('E2E-25: keys set aside are used again once the server holds them again, and not before', async () => {
    const s = server();
    const { first } = await set(s);
    const account = s.accountKey!;
    s.tamper('another');
    expect(await keyState(first, user)).toBe('enter');
    expect(first.kept.get(user)).toMatchObject({ aside: true });
    s.tamper(account);
    expect(await keyState(first, user)).toBe('ready');
    expect(first.kept.get(user)!.aside).toBeUndefined();
  });

  // This device's session was signed in anew, so it joins again: each answer to that, and what becomes of the keys here.
  it.each<[string, Result<void>, KeyState, 'used' | 'aside' | 'gone']>([
    ['taken', ok(undefined), 'ready', 'used'],
    ['removed by the person meanwhile', no('device_removed'), 'enter', 'gone'],
    ['the keys replaced meanwhile', no('keys_changed'), 'enter', 'aside'],
    ['no answer', no('network', 0), no('network', 0), 'used'],
    ['a server in trouble', no('server', 500), no('server', 500), 'used'],
  ])('E2E-15, E2E-25: joining again, %s', async (_, answer, stands, keys) => {
    const s = server();
    const { first } = await set(s);
    s.devices.clear();
    const asked = { ...first, api: { ...s.api, joinDevice: async () => answer } };
    expect(await keyState(asked, user)).toEqual(stands);
    const kept = first.kept.get(user);
    expect(kept === undefined ? 'gone' : kept.aside === true ? 'aside' : 'used').toBe(keys);
  });

  it('E2E-15: a removed device keeps nothing, though the server still names the same account key', async () => {
    const s = server();
    const { first } = await set(s);
    for (const device of s.devices.values()) device.removed = true;
    expect(await keyState(first, user)).toBe('enter');
    expect(first.kept.size).toBe(0);
  });

  // no requirement: with no answer nothing is made, checked or changed, and the person is told of the connection
  it('with no answer from the server says so, and shows no new key', async () => {
    const s = server();
    const { first, recoveryKey } = await set(s);
    const before = structuredClone(first.kept.get(user));
    s.goDown(true);
    const none = { ok: false, error: 'network' };
    expect(await keyState(first, user)).toMatchObject(none);
    expect(await checkKey(first, user, recoveryKey)).toMatchObject(none);
    expect(await beginStartOver(first, user)).toMatchObject(none);
    expect(await beginReplaceKey(first, user)).toMatchObject(none);
    expect(await restore(on(s), user, recoveryKey)).toMatchObject(none);
    expect(first.kept.get(user)).toEqual(before);
  });

  it('E2E-17: what is typed that is no key is wrong, and one of a person with no backup is too', async () => {
    const s = server();
    const { first, recoveryKey } = await set(s);
    expect(await checkKey(first, user, 'not a key')).toBe(false);
    expect(await checkKey(first, user, recoveryKey)).toBe(true);
    s.forget();
    expect(await checkKey(first, user, recoveryKey)).toBe(false);
    expect(await restore(first, user, recoveryKey)).toMatchObject({ ok: false, error: 'no_keys' });
  });

  it('E2E-17: a new recovery key is made only on a device that has the keys the server holds', async () => {
    const s = server();
    const { first } = await set(s);
    expect(await beginReplaceKey(on(s), user)).toMatchObject({ ok: false, error: 'no_keys' });
    // Its session is not joined to its keys, the account key still the same.
    s.devices.clear();
    expect(await beginReplaceKey(first, user)).toMatchObject({ ok: false, error: 'keys_changed' });
    s.forget();
    expect(await beginReplaceKey(first, user)).toMatchObject({ ok: false, error: 'no_keys' });
  });
});
