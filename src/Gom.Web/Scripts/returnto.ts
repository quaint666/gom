import { say } from './say.js';

/** Where Help and the privacy policy lead back to: Settings when they were opened from it (`?from=settings`), else the start of Gom. */
export const FROM_SETTINGS = 'from=settings';

export function returnTo(search: string = typeof location === 'undefined' ? '' : location.search): { href: string; label: (start: string) => string } {
  const fromSettings = new URLSearchParams(search).get('from') === 'settings';
  return { href: fromSettings ? '/settings' : '/', label: (start) => fromSettings ? say.common.backToSettings : start };
}
