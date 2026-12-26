/**
 * What a linking code says (docs/encryption.md §5): the request's id and the new device's public key, which is nowhere else. Not a
 * web address, so another camera app can do nothing with it.
 */
export interface LinkCode { id: string; publicKey: Uint8Array<ArrayBuffer> }

export const PREFIX = 'GOM LINK 1';
/** How often the device showing a code asks whether the other has answered. */
export const LINK_POLL_MS = 2000;
const FORM = new RegExp(`^${PREFIX} ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}) ([A-Za-z0-9_-]{43})$`);

export const linkCode = (id: string, publicKey: Uint8Array): string =>
  `${PREFIX} ${id} ${btoa(String.fromCharCode(...publicKey)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`;

/** Null for anything that is not a Gom linking code. */
export function parseLinkCode(text: string): LinkCode | null {
  const found = FORM.exec(text);
  if (found === null) return null;
  return { id: found[1]!, publicKey: Uint8Array.from(atob(found[2]!.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0)) };
}
