import type { Api } from './api.js';
import { safeNext } from './pages/signin.js';

/**
 * A page the Linux app carries itself (`desktop/`, which marks it `data-bundled`): it did not come from the server, so it does not
 * move with the server's deploys (PLT-44), and what the server does for a page before sending it is done here.
 */
export const isBundled = (): boolean => document.body.dataset['bundled'] !== undefined;

/**
 * Opens such a page as the server would have served it: Chats, Contacts and Settings are for someone signed in, and the sign-in
 * page for someone who is not (PLT-46, the server's own rule in Program.cs). Asking also shows at once that the app is too old
 * (the answer's hook takes the page over, and nothing is opened). No answer opens the page, which says so itself.
 */
export async function openBundled(api: Api, page: string, needsSignIn: boolean, open: () => void, replace: (path: string) => void): Promise<void> {
  if (!needsSignIn && page !== 'signin') { open(); return; }
  const me = await api.me();
  if (!me.ok && (me.error === 'app_update_required' || me.error === 'update_required')) return;
  if (needsSignIn && !me.ok && me.error === 'unauthorized') replace(`/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`);
  else if (page === 'signin' && me.ok) replace(safeNext(new URLSearchParams(location.search).get('next')));
  else open();
}
