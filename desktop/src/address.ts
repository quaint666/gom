/** What a typed server address came to: its origin, or why it cannot be used. */
export type Address = { ok: true; origin: string } | { ok: false; reason: 'empty' | 'invalid' | 'insecure' };

/** Pages from here may come over plain http, so a server on this computer can be tried without a certificate. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The origin of the server a person typed. "gom.example.org" means https; only https is taken, or http for this computer
 * itself. A path, query or sign-in in the address is dropped (a pasted link to a chat still finds the server), and an address
 * with a user name or password in it is refused.
 */
export function parseAddress(input: string): Address {
  const typed = input.trim();
  if (typed === '') return { ok: false, reason: 'empty' };
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`); } catch { return { ok: false, reason: 'invalid' }; }
  if (url.hostname === '' || url.username !== '' || url.password !== '') return { ok: false, reason: 'invalid' };
  if (url.protocol === 'https:') return { ok: true, origin: url.origin };
  if (url.protocol === 'http:') return LOOPBACK.has(url.hostname) ? { ok: true, origin: url.origin } : { ok: false, reason: 'insecure' };
  return { ok: false, reason: 'invalid' };
}
