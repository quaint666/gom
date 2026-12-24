/** A server that follows the rules the page leans on, and one browser's storage, for the tests of the keys. */
import { expect } from 'vitest';
import type { Failure, Result } from '../Scripts/api.js';
import { beginSetup, type KeyDeps, type KeysApi } from '../Scripts/keys/flow.js';
import type { Kept, KeyStore } from '../Scripts/keys/store.js';

export const user = 'u-1';
export const ok = <T>(data: T): Result<T> => ({ ok: true, data });
export const no = (error: Failure['error'], status = 409): Failure => ({ ok: false, status, error });

/** The server's rules as far as the page leans on them, and everything it was sent. */
export function server() {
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
      // Only the keys named are replaced; the same start-over again is fine.
      if (body.replaces !== accountKey) return answer(body.accountKey === accountKey ? ok(undefined) : no('keys_changed'));
      devices.clear();
      store(body, (backup?.version ?? 0) + 1);
      return answer(ok(undefined));
    },
    newBackup: (body) => {
      sent.push({ call: 'newBackup', body });
      if (body.password !== 'right') return answer(no('wrong_password', 400));
      if (body.accountKey !== accountKey) return answer(no('keys_changed'));
      if (body.wrappedKey === backup!.wrappedKey && body.data === backup!.data) return answer(ok(undefined));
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
    /** A server restored from a copy made before anyone set up. */
    forget: () => { accountKey = null; backup = null; devices.clear(); },
    /** A server that swaps the account key for its own. */
    tamper: (key: string) => { accountKey = key; },
  };
}

/** One browser's storage. */
export function browser() {
  const kept = new Map<string, Kept>();
  const store: KeyStore = {
    load: (id) => Promise.resolve(kept.get(id) ?? null),
    save: (value) => { kept.set(value.userId, structuredClone(value)); return Promise.resolve(); },
    wipe: (id) => { kept.delete(id); return Promise.resolve(); },
    wipeOthers: (id) => { for (const other of [...kept.keys()]) if (other !== id) kept.delete(other); return Promise.resolve(); },
  };
  return { store, kept };
}

export const on = (s: ReturnType<typeof server>, b = browser()): KeyDeps & { kept: Map<string, Kept> } => ({ api: s.api, store: b.store, kept: b.kept });

/** A person set up on one browser, and the recovery key they were shown. */
export async function set(s: ReturnType<typeof server>) {
  const first = on(s);
  const setup = beginSetup(first, user);
  expect((await setup.finish()).ok).toBe(true);
  return { first, recoveryKey: setup.recoveryKey };
}

