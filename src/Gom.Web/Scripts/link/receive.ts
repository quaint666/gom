/** The new device's side of linking by QR code (docs/encryption.md §5): show a code, wait, and take the keys sealed to it. */
import { encodeQR } from 'qr';
import type { Api, Failure } from '../api.js';
import { fits, fromBase64, publicOf, toBase64 } from '../keys/crypto.js';
import { adopt } from '../keys/flow.js';
import type { KeyStore } from '../keys/store.js';
import { linkCode } from './code.js';
import { newLinkKeys, type Opened } from './seal.js';

export interface ReceiveDeps { api: Pick<Api, 'openLink' | 'takeLink' | 'keys' | 'joinDevice'>; store: KeyStore }

/** `gone`: the code has run out. `mismatch`: what came is not this person's keys, and nothing was kept. */
export type Received = 'waiting' | 'done' | 'gone' | 'mismatch' | Failure;

export interface Receiving {
  code: string;
  /** The code's squares, with their quiet border. */
  cells: boolean[][];
  seconds: number;
  check(): Promise<Received>;
}

export async function beginReceive({ api, store }: ReceiveDeps, userId: string): Promise<Receiving | Failure> {
  const keys = await newLinkKeys();
  const opened = await api.openLink();
  if (!opened.ok) return opened;
  const { id, seconds } = opened.data;
  const code = linkCode(id, keys.publicKey);
  /** Handed out once by the server, so kept here until it is taken in or refused. */
  let held: Opened | null = null;

  async function check(): Promise<Received> {
    if (held === null) {
      const taken = await api.takeLink(id);
      if (!taken.ok) return taken.error === 'link_gone' ? 'gone' : taken;
      if (taken.data.sealed === null) return 'waiting';
      held = await keys.open(userId, id, fromBase64(taken.data.sealed));
      if (held === null) return 'mismatch';
    }
    const server = await api.keys();
    if (!server.ok) return server;
    // Only what the server holds for this person is taken: the account key friends compare, and a backup key that opens theirs.
    const { accountKey, backup } = server.data;
    if (accountKey === null || backup === null || accountKey !== toBase64(publicOf(held.accountSecret))
      || !await fits(held.backupKey, userId, fromBase64(backup.data))) return 'mismatch';
    return adopt({ api, store }, userId, accountKey, held);
  }

  return { code, cells: encodeQR(code, 'raw', { ecc: 'medium', border: 4 }), seconds, check };
}
