import type { Session } from 'electron';
import { originOf, permissionAllowed } from './guard.js';
import type { ShareAnswer, ShareRequest } from './screen.js';

/**
 * What a page may ask the computer for, for every window of this session: yes only to the server's own pages and only for what Gom
 * uses (`guard.ts`). Sharing the screen is not a plain yes: Electron has no picker of its own, so `share` (`screen.ts`) answers it.
 */
export function lockPermissions(session: Session, server: () => string | null, share: (request: ShareRequest, answer: ShareAnswer) => void): void {
  session.setPermissionRequestHandler((_contents, permission, answer, details) => answer(permissionAllowed(permission, originOf(details.requestingUrl ?? ''), server())));
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) => permissionAllowed(permission, originOf(requestingOrigin), server()));
  session.setDisplayMediaRequestHandler((request, answer) => share(request, answer));
}
