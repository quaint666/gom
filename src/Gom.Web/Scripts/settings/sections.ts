import { OWNER_PARTS, type OwnerPart } from '../pages/owner.js';
import { say } from '../say.js';

/**
 * The parts of Settings, each at /settings/{code}: a phone shows the menu, then one part with a way back; a wide screen shows the menu
 * beside the open part (Hồ sơ when none is). The owner's parts are only for the owner. The server lists the same codes (Pages.cs).
 */
export const SECTIONS = ['profile', 'notifications', 'appearance', 'mystickers', 'privacy', 'account', 'encryption', ...OWNER_PARTS, 'reports', 'storage'] as const;
export type Section = typeof SECTIONS[number];
export const OWNER_ONLY: readonly Section[] = [...OWNER_PARTS, 'reports', 'storage'];
export const isOwnerPart = (s: Section): s is OwnerPart => (OWNER_PARTS as readonly string[]).includes(s);

/** The part an address names, or null for the menu (an unknown name is the menu too). */
export function sectionOf(path: string): Section | null {
  const code = /^\/settings\/([a-z]+)\/?$/.exec(path)?.[1];
  return (SECTIONS as readonly string[]).includes(code ?? '') ? code as Section : null;
}

export const titleOf = (s: Section): string => ({
  profile: say.settings.profile, notifications: say.settings.notifications, appearance: say.settings.appearanceAndLanguage, mystickers: say.settings.myStickers,
  privacy: say.settings.privacy, account: say.settings.account, encryption: say.keys.title, invites: say.owner.invites, requests: say.owner.signUp,
  members: say.owner.members, stickers: say.owner.stickers, contact: say.owner.contactHeading, reports: say.owner.reports, storage: say.settings.storage,
})[s];
