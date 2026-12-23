import { describe, expect, it } from 'vitest';
import type { Failure, Result } from '../Scripts/api.js';
import { beginReplaceKey, beginSetup, beginStartOver, checkKey, keyState, restore, type KeyDeps, type KeysApi } from '../Scripts/keys/flow.js';
import type { Kept, KeyStore } from '../Scripts/keys/store.js';

const user = 'u-1';
const ok = <T>(data: T): Result<T> => ({ ok: true, data });
const no = (error: Failure['error'], status = 409): Failure => ({ ok: false, status, error });

/** The server's rules as far as the page leans on them, and everything it was sent. */
function server() {
  let accountKey: string | null = null;
  let backup: { wrappedKey: string; data: string; version: number; updatedAt: string } | null = null;
  const devices = new Map<string, { bound: boolean; removed: boolean }>();
  const sent: { call: string; body: unknown }[] = [];
  let down = false;
  let lose = false;
  const answer = <T>(result: Result<T>): Promise<Result<T>> => Promise.resolve(lose ? (lose = false, no('network', 0)) : result);
  const store = (body: { accountKey: string; wrappedKey: string; data: string; device: { id: string } }, version: number) => {
    accountKey = body.accountKey;
    backup = { wrappedKey: body.wrappedKey, data: body.data, version, updatedAt: '2026-12-23T00:00:00Z' };
    devices.set(body.device.id, { bound: true, removed: false });
  };
  let first = '';
  const api: KeysApi = {
    keys: (device) => {
      if (down) return Promise.resolve(no('network', 0));
      const found = device === undefined ? undefined : devices.get(device);
      return Promise.resolve(ok({ accountKey, backup, device: found === undefined ? 'unknown' : found.removed ? 'removed' : found.bound ? 'known' : 'unbound' }));
    },
    setUpKeys: (body) => {
      sent.push({ call: 'setUp', body });
      if (down) return Promise.resolve(no('network', 0));
      if (accountKey !== null) return answer(JSON.stringify(body) === first ? ok(undefined) : no('keys_exist'));
      first = JSON.stringify(body);
      store(body, 1);
      return answer(ok(undefined));
    },
    joinDevice: (id, body) => {
      sent.push({ call: 'join', body });
      if (body.accountKey !== accountKey) return answer(no('keys_changed'));
      if (devices.get(id)?.removed) return answer(no('device_removed'));
      devices.set(id, { bound: true, removed: false });
      return answer(ok(undefined));
    },
    startOverKeys: (body) => {
      sent.push({ call: 'startOver', body });
      if (body.password !== 'right') return answer(no('wrong_password', 400));
      devices.clear();
      store(body, (backup?.version ?? 0) + 1);
      return answer(ok(undefined));
    },
    newBackup: (body) => {
      sent.push({ call: 'newBackup', body });
      if (body.password !== 'right') return answer(no('wrong_password', 400));
      if (body.version !== backup!.version) return answer(no('backup_changed'));
      backup = { ...backup!, wrappedKey: body.wrappedKey, data: body.data, version: body.version + 1 };
      return answer(ok(undefined));
    },
  };
  return {
    api, sent, devices,
    goDown: (yes: boolean) => { down = yes; },
    /** The next write is done, and its answer lost on the way. */
    loseAnswer: () => { lose = true; },
    get accountKey() { return accountKey; },
  };
}

/** One browser's storage. */
function browser() {
  const kept = new Map<string, Kept>();
  const store: KeyStore = {
    load: (id) => Promise.resolve(kept.get(id) ?? null),
    save: (value) => { kept.set(value.userId, structuredClone(value)); return Promise.resolve(); },
    wipe: (id) => { kept.delete(id); return Promise.resolve(); },
  };
  return { store, kept };
}

const on = (s: ReturnType<typeof server>, b = browser()): KeyDeps & { kept: Map<string, Kept> } => ({ api: s.api, store: b.store, kept: b.kept });

/** A person set up on one browser, and the recovery key they were shown. */
async function set(s: ReturnType<typeof server>) {
  const first = on(s);
  const setup = beginSetup(first, user);
  expect((await setup.finish()).ok).toBe(true);
  return { first, recoveryKey: setup.recoveryKey };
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
    const me: KeyDeps = { api: s.api, store: { load: () => Promise.reject(new Error('no IndexedDB')), save: () => Promise.reject(new Error('no')), wipe: () => Promise.resolve() } };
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
    const over = beginStartOver(lost, user);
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
    const everything = JSON.stringify(s.sent);
    const forms = (b: Uint8Array) => [btoa(String.fromCharCode(...b)), [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), JSON.stringify([...b]).slice(1, -1)];
    for (const secret of [identity.accountSecret, identity.deviceSecret, identity.backupKey]) for (const form of forms(secret)) expect(everything).not.toContain(form);
    expect(everything).not.toContain(recoveryKey);
    expect(everything).not.toContain(recoveryKey.replaceAll('-', ''));
  });
});
