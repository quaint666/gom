import { say } from '../say.js';
import type { Api } from '../api.js';
import type { Desktop } from '../desktop.js';

/**
 * The owner's news on the desktop app (PLT-35), which gets no push: someone asking to join, and a message to the owner, worded at
 * this computer's level as the server words them, never with their note or words. The first look says nothing of what was already
 * waiting. A click on one opens the owner's page for it (`OWNER_NOTES`).
 */
export const OWNER_NOTES: Readonly<Record<string, string>> = { 'join-requests': '/settings/requests', contact: '/settings/contact' };

export function createOwnerNews(api: Pick<Api, 'signUpRequests' | 'contactMessages'>, desktop: Pick<Desktop, 'notify' | 'settings'>, visible: () => boolean) {
  const seen = new Map<string, Set<string>>();
  /** Those not seen at an earlier look, which this one now counts as seen. */
  function fresh<T>(kind: string, items: T[], id: (item: T) => string): T[] {
    const before = seen.get(kind);
    seen.set(kind, new Set(items.map(id)));
    return before === undefined ? [] : items.filter((item) => !before.has(id(item)));
  }
  const tell = (c: string, body: string): void => { if (!visible()) desktop.notify({ c, title: say.settings.pushPreview.nothing[0], body }); };
  return {
    async refresh(): Promise<void> {
      const [asked, written] = await Promise.all([api.signUpRequests(), api.contactMessages()]);
      if (asked.ok) {
        for (const request of fresh('join-requests', asked.data.requests.filter((r) => !r.refused), (r) => r.gomId)) {
          tell('join-requests', desktop.settings().level === 'nothing' ? say.friends.someoneAsksToJoin : say.friends.asksToJoin(request.displayName));
        }
      }
      if (written.ok && fresh('contact', written.data.messages, (m) => m.id).length > 0) tell('contact', say.friends.newContactMessage);
    },
  };
}
