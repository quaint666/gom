import type { Session } from 'electron';
import { originOf, permissionAllowed } from './guard.js';

/**
 * What a page may ask the computer for, for every window of this session: yes only to the server's own pages and only for what Gom
 * uses (`guard.ts`). Sharing the screen is refused for now: Electron gives no picker of its own, and Gom's screen share is the
 * next part of the app.
 */
export function lockPermissions(session: Session, server: () => string | null): void {
  session.setPermissionRequestHandler((_contents, permission, answer, details) => answer(permissionAllowed(permission, originOf(details.requestingUrl ?? ''), server())));
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) => permissionAllowed(permission, originOf(requestingOrigin), server()));
  session.setDisplayMediaRequestHandler((_request, answer) => answer(null));
}
