/**
 * The side that has the keys (docs/encryption.md §5): what a scanned code asks for, or, on a computer, the code to show and who
 * scanned it; and sending the keys once confirmed.
 */
import type { Api, Failure } from '../api.js';
import { encodeQR } from 'qr';
import { fromBase64, toBase64, type Bytes } from '../keys/crypto.js';
import type { KeyStore } from '../keys/store.js';
import { ANSWER_LABEL, ASK_LABEL, parseLinkCode, shownCode } from './code.js';
import { sealKeys } from './seal.js';
import { STAMP_BYTES, stamp, stampFits } from './stamp.js';

type GiveDeps = { api: Pick<Api, 'keys' | 'answerLink'>; store: KeyStore };
export type SendDeps = GiveDeps & { api: Pick<Api, 'linkDevice'> };
export type ShowDeps = GiveDeps & { api: Pick<Api, 'openLink' | 'askedLink'> };

/** `gone`: the code has run out or was used. `no_keys`: this device no longer holds the person's keys. */
export interface Offer {
  /** What the server calls the device that shows the code. */
  device: string;
  /** Nothing is sent until this is called. */
  send(): Promise<'sent' | 'gone' | 'no_keys' | Failure>;
}

/** Seals the person's keys to `publicKey` and sends them; `finish` adds what the request needs besides. */
async function give({ api, store }: GiveDeps, userId: string, requestId: string, publicKey: Uint8Array,
  finish: (sealed: Bytes) => Promise<Bytes>): ReturnType<Offer['send']> {
  const kept = await store.load(userId);
  if (kept === null || kept.aside === true || kept.pending !== undefined) return 'no_keys';
  const server = await api.keys(kept.identity.deviceId);
  if (!server.ok) return server;
  // Keys replaced or this device removed meanwhile: what it holds is not the person's any more.
  if (server.data.accountKey !== toBase64(kept.identity.accountPublic) || server.data.device !== 'known') return 'no_keys';
  const sealed = await finish(await sealKeys(publicKey, userId, requestId, kept.identity));
  const sent = await api.answerLink(requestId, toBase64(sealed));
  if (sent.ok) return 'sent';
  return sent.error === 'link_gone' ? 'gone' : sent.error === 'no_keys' ? 'no_keys' : sent;
}

/** Null for a code that is not a linking code. */
export async function offerKeys(deps: SendDeps, userId: string, code: string): Promise<Offer | 'gone' | Failure | null> {
  const asked = parseLinkCode(code);
  if (asked === null) return null;
  const found = await deps.api.linkDevice(asked.id);
  if (!found.ok) return found.error === 'link_gone' ? 'gone' : found;
  return { device: found.data.device, send: () => give(deps, userId, asked.id, asked.publicKey, async (sealed) => sealed) };
}

/** `waiting`: nobody has scanned yet. `unmatched`: who did does not hold the code's secret, and nothing is to be sent. */
export type Scanned = 'waiting' | 'gone' | 'unmatched' | Offer | Failure;

export interface Shown {
  code: string;
  cells: boolean[][];
  seconds: number;
  check(): Promise<Scanned>;
}

/** A computer's code, holding a secret made here that goes nowhere but the screen (E2E-121). */
export async function beginShow(deps: ShowDeps, userId: string): Promise<Shown | Failure> {
  const opened = await deps.api.openLink();
  if (!opened.ok) return opened;
  const { id, seconds } = opened.data;
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const of = (label: string) => ({ secret, label, userId, requestId: id });
  const code = shownCode(id, secret);

  async function check(): Promise<Scanned> {
    const found = await deps.api.askedLink(id);
    if (!found.ok) return found.error === 'link_gone' ? 'gone' : found;
    const { ask, device } = found.data;
    if (ask === null || device === null) return 'waiting';
    const bytes = fromBase64(ask);
    const publicKey = bytes.slice(0, -STAMP_BYTES);
    if (!await stampFits(of(ASK_LABEL), bytes.subarray(-STAMP_BYTES), publicKey)) return 'unmatched';
    const stamped = async (sealed: Bytes): Promise<Bytes> => {
      const whole = new Uint8Array(sealed.length + STAMP_BYTES);
      whole.set(sealed);
      whole.set(await stamp(of(ANSWER_LABEL), publicKey, sealed), sealed.length);
      return whole;
    };
    return { device, send: () => give(deps, userId, id, publicKey, stamped) };
  }

  return { code, cells: encodeQR(code, 'raw', { ecc: 'medium', border: 4 }), seconds, check };
}
