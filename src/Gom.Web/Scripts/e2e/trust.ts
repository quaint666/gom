/**
 * Whose a device is (docs/encryption.md §4). The server says who has which keys, and it is not believed by itself: the first account
 * key seen for a person is pinned, a device counts only with that person's certificate, and a changed key is taken with a notice,
 * unless the person was marked verified, when it waits for approval (as Signal does). A key that had already been replaced waits
 * for approval for anybody (E2E-69): whoever held it, as a lost device does, is not to be switched back to by the server.
 */
import { certified, fromBase64 } from '../keys/crypto.js';

export interface PublicDevice { id: string; publicKey: string; certificate: string; live: boolean; keyPackage?: string | null }
/** A member of a chat as the server describes them. */
export interface Person {
  id: string; accountKey: string | null; retiredKeys: { publicKey: string }[]; devices: PublicDevice[];
  /** The account's encryption key and the account key's signature over it, once published (E2E-54). */
  encryptionKey?: string | null; encryptionCertificate?: string | null;
  /**
   * The chat's key numbers neither their backup nor a handover has for them: a one-to-one chat's as numbers, anyone's handover
   * counted; a group's as [first, last] ranges, only this person's handovers counted.
   */
  lacks?: (number | [number, number])[];
}

/** What this device remembers of a person's account keys. `waiting`: a changed key of a verified person, not yet approved. */
export interface Pin {
  key: string; verified: boolean; earlier: string[]; waiting?: string;
  /** Counts the person's own marks, unmarks and approvals, so that a newer one is told from an older copy (E2E-60). */
  mark?: number;
  /** The one-to-one chat this person was first seen as the other one of (E2E-70). */
  chat?: string;
}
/** `changed`: taken, and the chat says so. `blocked`: not taken; nothing is sent until it is approved. */
export type Change = 'same' | 'first' | 'changed' | 'blocked';

export function look(pin: Pin | undefined, accountKey: string | null): { pin: Pin | undefined; change: Change } {
  if (accountKey === null) return { pin, change: 'same' };
  if (pin === undefined) return { pin: { key: accountKey, verified: false, earlier: [] }, change: 'first' };
  const { waiting: _, ...kept } = pin;
  if (accountKey === pin.key) return { pin: kept, change: 'same' };
  if (pin.verified || pin.earlier.includes(accountKey)) return { pin: { ...pin, waiting: accountKey }, change: 'blocked' };
  return { pin: { ...kept, key: accountKey, verified: false, earlier: [...pin.earlier, pin.key] }, change: 'changed' };
}

/** The person has compared nothing new yet: the waiting key is taken, and they are no longer marked verified. */
export const approve = ({ waiting, ...pin }: Pin): Pin =>
  waiting === undefined ? pin : { ...pin, key: waiting, verified: false, earlier: [...pin.earlier, pin.key].filter((key) => key !== waiting), mark: (pin.mark ?? 0) + 1 };

export interface Leaf { userId: string; deviceId: string; publicKey: Uint8Array; certificate: Uint8Array }

/** Certified under one of these account keys. */
export function vouchedBy(leaf: Leaf, accountKeys: string[]): boolean {
  return accountKeys.some((key) => {
    try {
      return certified(fromBase64(key), leaf.userId, leaf.deviceId, leaf.publicKey, leaf.certificate);
    } catch {
      return false;
    }
  });
}

/**
 * Whether new messages may be sealed to this device: certified under its person's key as pinned now, and not removed or retired.
 * (The server saying a device is gone can only take it out, never let one in.)
 */
export function current(leaf: Leaf, person: Person | undefined, pin: Pin | undefined): boolean {
  if (person === undefined || pin === undefined || pin.waiting !== undefined) return false;
  return vouchedBy(leaf, [pin.key]) && person.devices.some((d) => d.id === leaf.deviceId && d.live);
}
