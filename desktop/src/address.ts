/** What a typed server address came to: its origin, or why it cannot be used. */
export type Address = { ok: true; origin: string; invite?: string } | { ok: false; reason: 'empty' | 'invalid' | 'insecure' };

/**
 * An invite's address on the server: `/join/#` and its token (32 random bytes in base64url: 43 characters, `Tokens.cs`; a test keeps
 * the two the same), or, for a link made before, `/join/` and the token. Nothing else of a pasted address is kept.
 */
const INVITE_PATH = /^\/join\/#?[A-Za-z0-9_-]{43}$/;

/** Pages from here may come over plain http, so a server on this computer can be tried without a certificate. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The origin of the server a person typed. "gom.example.org" means https; only https is taken, or http for this computer
 * itself. A path, query or sign-in in the address is dropped (a pasted link to a chat still finds the server), except that of an
 * invite (`invite`): someone who pastes the link they were sent is taken to it once the address is saved. An address with a user name
 * or password in it is refused.
 */
export function parseAddress(input: string): Address {
  const typed = input.trim();
  if (typed === '') return { ok: false, reason: 'empty' };
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`); } catch { return { ok: false, reason: 'invalid' }; }
  if (url.hostname === '' || url.username !== '' || url.password !== '') return { ok: false, reason: 'invalid' };
  const path = url.pathname === '/join/' ? url.pathname + url.hash : url.pathname;
  const invite = INVITE_PATH.test(path) ? { invite: path } : {};
  if (url.protocol === 'https:') return { ok: true, origin: url.origin, ...invite };
  if (url.protocol === 'http:') return LOOPBACK.has(url.hostname) ? { ok: true, origin: url.origin, ...invite } : { ok: false, reason: 'insecure' };
  return { ok: false, reason: 'invalid' };
}
