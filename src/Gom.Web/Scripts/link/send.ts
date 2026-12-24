/** The side that has the keys (docs/encryption.md §5): what a scanned code asks for, and sending the keys once confirmed. */
import type { Api, Failure } from '../api.js';
import { toBase64 } from '../keys/crypto.js';
import type { KeyStore } from '../keys/store.js';
import { parseLinkCode } from './code.js';
import { sealKeys } from './seal.js';

export interface SendDeps { api: Pick<Api, 'keys' | 'linkDevice' | 'answerLink'>; store: KeyStore }

/** `gone`: the code has run out or was used. `no_keys`: this device no longer holds the person's keys. */
export interface Offer {
  /** What the server calls the device that shows the code. */
  device: string;
  /** Nothing is sent until this is called. */
  send(): Promise<'sent' | 'gone' | 'no_keys' | Failure>;
}

/** Null for a code that is not a linking code. */
export async function offerKeys({ api, store }: SendDeps, userId: string, code: string): Promise<Offer | 'gone' | Failure | null> {
  const asked = parseLinkCode(code);
  if (asked === null) return null;
  const found = await api.linkDevice(asked.id);
  if (!found.ok) return found.error === 'link_gone' ? 'gone' : found;
  return {
    device: found.data.device,
    async send() {
      const kept = await store.load(userId);
      if (kept === null || kept.aside === true || kept.pending !== undefined) return 'no_keys';
      const server = await api.keys(kept.identity.deviceId);
      if (!server.ok) return server;
      // Keys replaced or this device removed meanwhile: what it holds is not the person's any more.
      if (server.data.accountKey !== toBase64(kept.identity.accountPublic) || server.data.device !== 'known') return 'no_keys';
      const sealed = await sealKeys(asked.publicKey, userId, asked.id, kept.identity);
      const sent = await api.answerLink(asked.id, toBase64(sealed));
      if (sent.ok) return 'sent';
      return sent.error === 'link_gone' ? 'gone' : sent.error === 'no_keys' ? 'no_keys' : sent;
    },
  };
}
