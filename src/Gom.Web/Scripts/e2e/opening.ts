/**
 * What it takes to open one message of an encrypted chat with what a device already holds: whose device signed it and whether it is
 * believed (E2E-48, E2E-63), then the signature and the words. The page (session.ts) and the notification (notice.ts, run by the
 * service worker) both open through here; nothing here agrees keys, so the worker carries no MLS.
 */
import { fromBase64, type Bytes } from '../keys/crypto.js';
import type { Sealed } from '../api.js';
import { openMessage, type Content, type Header } from './envelope.js';
import { vouchedBy, type Person, type Pin } from './trust.js';

/** What the signature covers that travels readably. */
export interface Meta { sender: string; clientId: string }
/** A message opened; `unchecked`: its sender is vouched for by the server alone (E2E-63). */
export type Opened = Content & { unchecked?: true };
/** A kept content key, and whether the person's backup has it. */
export interface Kept { key: Bytes; saved: boolean }

/** The names a chat's content key and a person's pin are kept under, in this browser's storage. */
export const contentName = (chat: string, number: number) => `key:${chat}:${number}`;
export const pinName = (person: string) => `pin:${person}`;

export const header = (chat: string, meta: Meta, replyTo: string | null | undefined, keyNumber: number, revision = 0): Header =>
  ({ chat, sender: meta.sender, clientId: meta.clientId, replyTo: replyTo ?? '', keyNumber, revision });

/** The newest revision of a message this device has opened, and whether it was a sticker. */
export interface Seen { n: number; sticker?: true }
export const seenName = (chat: string, meta: Meta) => `rev:${chat}:${meta.sender}:${meta.clientId}`;
/** A revision lower than one seen is an old edit offered again (E2E-41); a sticker is never edited, nor edited into (MED-11). */
export const current = (said: Content, revision: number, seen: Seen | undefined): boolean =>
  revision >= (seen?.n ?? 0) && !(revision > 0 && ('sticker' in said || seen?.sticker === true));

export interface Signer { key: Bytes; unchecked: boolean }

/**
 * The sending device's key, when it is that person's: certified under an account key pinned here, now or earlier (`own`: the
 * person's own, for their other devices). `unchecked`: under one only the server says they had. Null: not theirs.
 */
export function signerOf(person: Person, device: string, pin: Pin | undefined, own: string | null): Signer | null {
  const found = person.devices.find((d) => d.id === device);
  if (found === undefined) return null;
  const seen = [...(pin === undefined ? [] : [pin.key, ...pin.earlier]), ...(own === null ? [] : [own])];
  const leaf = { userId: person.id, deviceId: device, publicKey: fromBase64(found.publicKey), certificate: fromBase64(found.certificate) };
  if (vouchedBy(leaf, seen)) return { key: leaf.publicKey as Bytes, unchecked: false };
  return vouchedBy(leaf, person.retiredKeys.map((k) => k.publicKey)) ? { key: leaf.publicKey as Bytes, unchecked: true } : null;
}

/** Null when it is not what that device signed, or does not open. */
export async function openSealed(contentKey: Bytes, signer: Signer, chat: string, meta: Meta, sealed: Sealed): Promise<Opened | null> {
  const content = await openMessage(contentKey, header(chat, meta, sealed.replyTo, sealed.keyNumber, sealed.revision),
    { ciphertext: fromBase64(sealed.ciphertext), signature: fromBase64(sealed.signature) }, signer.key);
  return content !== null && signer.unchecked ? { ...content, unchecked: true } : content;
}
