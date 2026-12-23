/**
 * What a device does with its person's keys (docs/encryption.md §6): set them up, get them back with the recovery key, start over,
 * check or replace the recovery key. The screens call these; nothing here draws. A secret never goes to the server.
 */
import type { Api, Failure, Result } from '../api.js';
import { certify, fits, fromBase64, newIdentity, open, publicOf, seal, toBase64, type Identity } from './crypto.js';
import { newRecoveryKey, parseRecoveryKey } from './recovery.js';
import type { KeyStore } from './store.js';

export type KeysApi = Pick<Api, 'keys' | 'setUpKeys' | 'joinDevice' | 'startOverKeys' | 'newBackup'>;
export type SetUpBody = Parameters<Api['setUpKeys']>[0];
export interface KeyDeps { api: KeysApi; store: KeyStore }

/** `setup`: no keys anywhere yet. `enter`: this device needs the recovery key. `unavailable`: this browser cannot store keys. */
export type KeyState = 'ready' | 'setup' | 'enter' | 'unavailable' | Failure;

/** A step with a new recovery key to show first; `finish` sends it once the person has saved it, and may be tried again. */
export interface NewKey<Args extends unknown[]> { recoveryKey: string; finish(...args: Args): Promise<Result<void>> }

/** One tab at a time where the browser can say so, as they share one storage. */
const alone = <T>(run: () => Promise<T>): Promise<T> =>
  navigator.locks === undefined ? run() : navigator.locks.request('gom-keys', run) as Promise<T>;
/** The server's answers that mean what is kept here is no longer this person's. */
const STALE: ReadonlySet<string> = new Set(['keys_exist', 'keys_changed', 'device_removed']);

const deviceOf = (userId: string, me: Identity) => ({
  publicKey: toBase64(me.devicePublic),
  certificate: toBase64(certify(me.accountSecret, userId, me.deviceId, me.devicePublic)),
});

async function body(userId: string, me: Identity, recoveryKey: string): Promise<SetUpBody> {
  const sealed = await seal(parseRecoveryKey(recoveryKey)!, userId, me.backupKey, me.accountSecret);
  return {
    accountKey: toBase64(me.accountPublic), wrappedKey: toBase64(sealed.wrappedKey), data: toBase64(sealed.data),
    device: { id: me.deviceId, ...deviceOf(userId, me) },
  };
}

export function keyState(deps: KeyDeps, userId: string): Promise<KeyState> {
  // Anything thrown here is the browser's storage: the server's answers come back as values.
  return alone(() => stateOf(deps, userId)).catch(() => 'unavailable' as const);
}

async function stateOf({ api, store }: KeyDeps, userId: string): Promise<KeyState> {
  const kept = await store.load(userId);

  if (kept?.pending !== undefined) {
    const sent = await api.setUpKeys(kept.pending);
    if (sent.ok) { await store.save({ userId, identity: kept.identity }); return 'ready'; }
    if (!STALE.has(sent.error)) return sent;
    await store.wipe(userId);
    return 'enter';
  }

  const server = await api.keys(kept?.identity.deviceId);
  if (!server.ok) return server;
  const { accountKey, device } = server.data;
  if (accountKey === null) { await store.wipe(userId); return 'setup'; }
  if (kept === null) return 'enter';
  if (accountKey !== toBase64(kept.identity.accountPublic) || device === 'removed') { await store.wipe(userId); return 'enter'; }
  if (device === 'known') return 'ready';
  const joined = await api.joinDevice(kept.identity.deviceId, { accountKey, ...deviceOf(userId, kept.identity) });
  if (joined.ok) return 'ready';
  if (!STALE.has(joined.error)) return joined;
  await store.wipe(userId);
  return 'enter';
}

export function beginSetup({ api, store }: KeyDeps, userId: string): NewKey<[]> {
  const identity = newIdentity();
  const recoveryKey = newRecoveryKey();
  let pending: SetUpBody | null = null;
  return {
    recoveryKey,
    finish: () => alone(async () => {
      // Another tab set up meanwhile: its keys are left as they are.
      const kept = await store.load(userId);
      if (kept !== null && kept.identity.deviceId !== identity.deviceId) return { ok: false, status: 409, error: 'keys_exist' };
      pending ??= await body(userId, identity, recoveryKey);
      await store.save({ userId, identity, pending });
      const sent = await api.setUpKeys(pending);
      if (sent.ok) await store.save({ userId, identity });
      else if (STALE.has(sent.error)) await store.wipe(userId);
      return sent;
    }),
  };
}

/** For someone who has lost the recovery key: new keys altogether, with their password. What was encrypted before is lost to them. */
export function beginStartOver({ api, store }: KeyDeps, userId: string): NewKey<[password: string]> {
  const identity = newIdentity();
  const recoveryKey = newRecoveryKey();
  let fresh: SetUpBody | null = null;
  return {
    recoveryKey,
    async finish(password) {
      fresh ??= await body(userId, identity, recoveryKey);
      const sent = await api.startOverKeys({ password, ...fresh });
      if (sent.ok) await store.save({ userId, identity });
      return sent;
    },
  };
}

/** 'wrong' sends nothing: the key is tried here, against the backup the server holds. */
export async function restore({ api, store }: KeyDeps, userId: string, typed: string): Promise<'done' | 'wrong' | Failure> {
  const recovery = parseRecoveryKey(typed);
  if (recovery === null) return 'wrong';
  const server = await api.keys();
  if (!server.ok) return server;
  const { accountKey, backup } = server.data;
  if (accountKey === null || backup === null) return { ok: false, status: 409, error: 'no_keys' };
  const opened = await open(recovery, userId, { wrappedKey: fromBase64(backup.wrappedKey), data: fromBase64(backup.data) });
  if (opened === null) return 'wrong';
  // The server's account key is what friends will compare: it must be the one this backup holds.
  if (accountKey !== toBase64(publicOf(opened.accountSecret))) return { ok: false, status: 409, error: 'keys_changed' };
  const identity: Identity = { ...newIdentity(), ...opened, accountPublic: fromBase64(accountKey) };
  // Kept before it is sent: if the answer is lost, the next start joins with these same keys.
  await store.save({ userId, identity });
  const joined = await api.joinDevice(identity.deviceId, { accountKey, ...deviceOf(userId, identity) });
  return joined.ok ? 'done' : joined;
}

export async function checkKey({ api }: KeyDeps, userId: string, typed: string): Promise<boolean | Failure> {
  const recovery = parseRecoveryKey(typed);
  if (recovery === null) return false;
  const server = await api.keys();
  if (!server.ok) return server;
  const { backup } = server.data;
  return backup !== null && await open(recovery, userId, { wrappedKey: fromBase64(backup.wrappedKey), data: fromBase64(backup.data) }) !== null;
}

/**
 * A new recovery key for the same keys: only the sealed backup key changes, so the rest of the backup is sent back as it is. Only
 * from a device whose keys are still the person's, or the two halves would not match and nothing would open them.
 */
export async function beginReplaceKey({ api, store }: KeyDeps, userId: string): Promise<NewKey<[password: string]> | Failure> {
  const kept = await store.load(userId);
  const server = await api.keys(kept?.identity.deviceId);
  if (!server.ok) return server;
  const { accountKey, backup, device } = server.data;
  if (kept === null || backup === null || accountKey === null) return { ok: false, status: 409, error: 'no_keys' };
  if (accountKey !== toBase64(kept.identity.accountPublic) || device !== 'known' || !await fits(kept.identity.backupKey, userId, fromBase64(backup.data)))
    return { ok: false, status: 409, error: 'keys_changed' };
  const recoveryKey = newRecoveryKey();
  const sealed = await seal(parseRecoveryKey(recoveryKey)!, userId, kept.identity.backupKey, kept.identity.accountSecret);
  return {
    recoveryKey,
    finish: (password) => api.newBackup({ password, accountKey, wrappedKey: toBase64(sealed.wrappedKey), data: backup.data, version: backup.version }),
  };
}
