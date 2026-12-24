/** What to do with a link or a redirect: show it in the window, hand it to the system's browser, or refuse it. */
export type Navigation = 'allow' | 'external' | 'deny';

/** The origin of an address, or null when it has none worth comparing (a data or javascript address, or no address at all). */
export function originOf(address: string): string | null {
  try {
    const o = new URL(address).origin;
    return o === 'null' ? null : o;
  } catch { return null; }
}

/**
 * Pages of the allowed origins stay in the window. A web or mail link elsewhere goes to the system's browser or mail program, and
 * anything else (a file, a script, an app's own scheme) is refused. Origins are compared as parsed, never by the start of the text.
 */
export function decideNavigation(address: string, allowed: readonly string[]): Navigation {
  const origin = originOf(address);
  if (origin !== null && allowed.includes(origin)) return 'allow';
  let protocol: string;
  try { protocol = new URL(address).protocol; } catch { return 'deny'; }
  return protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:' ? 'external' : 'deny';
}

/** What a Gom page may ask the computer for: the camera and microphone, the screen, notifications, copying, full screen, and keeping the screen awake in a call. */
export const ALLOWED_PERMISSIONS: readonly string[] = ['media', 'display-capture', 'notifications', 'clipboard-sanitized-write', 'fullscreen', 'screen-wake-lock'];

/** A request is answered yes only when it is from the server's own pages and for something Gom uses. */
export const permissionAllowed = (permission: string, requestOrigin: string | null, server: string | null): boolean =>
  server !== null && requestOrigin === server && ALLOWED_PERMISSIONS.includes(permission);

/** The page's bridge answers the server's own pages only: not a sign-in page that is also allowed to load, and not another site. */
export const mayUseBridge = (senderOrigin: string | null, server: string | null): boolean => server !== null && senderOrigin === server;

/** The path of an address on the server's own pages, or null for any other address. */
const serverPath = (address: string, server: string | null): string | null =>
  server !== null && originOf(address) === server ? new URL(address).pathname : null;

export const isSignInPage = (address: string, server: string | null): boolean => serverPath(address, server) === '/sign-in';

/** The chats, contacts and settings hold the live connection; the signed-out pages have none to hold, and may carry a link's token. */
const KEEPS_ITS_PLACE = /^\/($|c\/|friends$|settings($|\/)|sign-in$|sign-up$|join($|\/)|reset($|\/))/;

/** Whether a window being hidden to the tray has to go back to the server's start page to hear of messages and calls. */
export const needsRootWhenHidden = (address: string, server: string | null): boolean => {
  const path = serverPath(address, server);
  return path !== null && !KEEPS_ITS_PLACE.test(path);
};
