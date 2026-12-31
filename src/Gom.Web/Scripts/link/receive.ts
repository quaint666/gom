/**
 * The new device's side of linking by QR code (docs/encryption.md §5): show a code, or scan a computer's and ask with a stamped
 * public key; then wait, and take the keys sealed to it.
 */
import { encodeQR } from 'qr';
import type { Api, Failure } from '../api.js';
import { fits, fromBase64, publicOf, toBase64 } from '../keys/crypto.js';
import { adopt } from '../keys/flow.js';
import type { KeyStore } from '../keys/store.js';
import { ANSWER_LABEL, ASK_LABEL, linkCode, parseShownCode } from './code.js';
import { newLinkKeys, type Opened } from './seal.js';
import { STAMP_BYTES, stamp, stampFits } from './stamp.js';

type TakeDeps = { api: Pick<Api, 'takeLink' | 'keys' | 'joinDevice'>; store: KeyStore };
export type ReceiveDeps = TakeDeps & { api: Pick<Api, 'openLink'> };
export type AskDeps = TakeDeps & { api: Pick<Api, 'askLink'> };

/** `gone`: the code has run out. `mismatch`: what came is not this person's keys, and nothing was kept. */
export type Received = 'waiting' | 'done' | 'gone' | 'mismatch' | Failure;

export interface Receiving {
  code: string;
  /** The code's squares, with their quiet border. */
  cells: boolean[][];
  seconds: number;
  check(): Promise<Received>;
}

/** Asks for the answer, and takes in keys that `open` accepts and the server's account and backup agree with. */
function waiter({ api, store }: TakeDeps, userId: string, id: string, open: (sealed: Uint8Array) => Promise<Opened | null>): () => Promise<Received> {
  /** Handed out once by the server, so kept here until it is taken in or refused. */
  let held: Opened | null = null;

  return async () => {
    if (held === null) {
      const taken = await api.takeLink(id);
      if (!taken.ok) return taken.error === 'link_gone' ? 'gone' : taken;
      if (taken.data.sealed === null) return 'waiting';
      held = await open(fromBase64(taken.data.sealed));
      if (held === null) return 'mismatch';
    }
    const server = await api.keys();
    if (!server.ok) return server;
    // Only what the server holds for this person is taken: the account key friends compare, and a backup key that opens theirs.
    const { accountKey, backup } = server.data;
    if (accountKey === null || backup === null || accountKey !== toBase64(publicOf(held.accountSecret))
      || !await fits(held.backupKey, userId, fromBase64(backup.data))) return 'mismatch';
    return adopt({ api, store }, userId, accountKey, held);
  };
}

export async function beginReceive(deps: ReceiveDeps, userId: string): Promise<Receiving | Failure> {
  const keys = await newLinkKeys();
  const opened = await deps.api.openLink();
  if (!opened.ok) return opened;
  const { id, seconds } = opened.data;
  const code = linkCode(id, keys.publicKey);
  const check = waiter(deps, userId, id, (sealed) => keys.open(userId, id, sealed));
  return { code, cells: encodeQR(code, 'raw', { ecc: 'medium', border: 4 }), seconds, check };
}

export interface Asking { check(): Promise<Received> }

/**
 * A scanned computer's code: sends it this device's public key, stamped with the code's secret, and takes only keys stamped with
 * it too. Null for a code that is not such a code.
 */
export async function beginAsk(deps: AskDeps, userId: string, scanned: string): Promise<Asking | 'gone' | Failure | null> {
  const shown = parseShownCode(scanned);
  if (shown === null) return null;
  const { id, secret } = shown;
  const keys = await newLinkKeys();
  const of = (label: string) => ({ secret, label, userId, requestId: id });
  const ask = new Uint8Array(keys.publicKey.length + STAMP_BYTES);
  ask.set(keys.publicKey);
  ask.set(await stamp(of(ASK_LABEL), keys.publicKey), keys.publicKey.length);
  const sent = await deps.api.askLink(id, toBase64(ask));
  if (!sent.ok) return sent.error === 'link_gone' ? 'gone' : sent;
  const check = waiter(deps, userId, id, async (answer) => {
    const sealed = answer.subarray(0, -STAMP_BYTES);
    return await stampFits(of(ANSWER_LABEL), answer.subarray(-STAMP_BYTES), keys.publicKey, sealed) ? keys.open(userId, id, sealed) : null;
  });
  return { check };
}
