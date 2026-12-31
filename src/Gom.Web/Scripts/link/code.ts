/**
 * What a linking code says (docs/encryption.md §5). Not a web address, so another camera app can do nothing with it. A new device
 * shows its public key, which is nowhere else; a computer with the keys shows a one-time secret, which is nowhere else.
 */
export interface LinkCode { id: string; publicKey: Uint8Array<ArrayBuffer> }
export interface ShownCode { id: string; secret: Uint8Array<ArrayBuffer> }

export const PREFIX = 'GOM LINK 1';
export const SHOWN_PREFIX = 'GOM LINK 2';
/** What a stamp is over begins with one of these: the new device's public key, or the keys sent back to it. */
export const ASK_LABEL = 'gom/link/ask/v1';
export const ANSWER_LABEL = 'gom/link/answer/v1';
/** How often the device showing a code, or one that has scanned one, asks what the other has done. */
export const LINK_POLL_MS = 2000;

const form = (prefix: string): RegExp => new RegExp(`^${prefix} ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}) ([A-Za-z0-9_-]{43})$`);

const code = (prefix: string, id: string, bytes: Uint8Array): string =>
  `${prefix} ${id} ${btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`;

function parse(prefix: string, text: string): { id: string; bytes: Uint8Array<ArrayBuffer> } | null {
  const found = form(prefix).exec(text);
  if (found === null) return null;
  return { id: found[1]!, bytes: Uint8Array.from(atob(found[2]!.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0)) };
}

export const linkCode = (id: string, publicKey: Uint8Array): string => code(PREFIX, id, publicKey);
export const shownCode = (id: string, secret: Uint8Array): string => code(SHOWN_PREFIX, id, secret);

/** Null for anything that is not a new device's code. */
export function parseLinkCode(text: string): LinkCode | null {
  const found = parse(PREFIX, text);
  return found === null ? null : { id: found.id, publicKey: found.bytes };
}

/** Null for anything that is not the code of a computer with the keys. */
export function parseShownCode(text: string): ShownCode | null {
  const found = parse(SHOWN_PREFIX, text);
  return found === null ? null : { id: found.id, secret: found.bytes };
}
