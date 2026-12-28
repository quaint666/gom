/**
 * The words of the public pages (privacy, terms, account deletion, setup guide, what's new) as data, in both languages, taken
 * from where the pages take them. Not part of any page: build.mjs writes them beside the built files, and the server fills
 * them in and gives them to a client that draws these pages itself (GET /api/pages/{language}, PageWords.cs). A number the server decides,
 * and whoever runs it, are left as `{name}`.
 */
import type { Limits } from '../limits.js';
import { en } from '../strings/en.js';
import { vi } from '../strings/vi.js';
import { POLICY_DATE, privacyIn } from './privacywords.js';
import { words } from './termswords.js';

/** Limits whose every number is its own name in braces; only whether there is encryption is a value, as the words turn on it. */
const named = (encryption: boolean): Limits => new Proxy({} as Limits, {
  get: (_, key: string) => (key === 'encryption' ? encryption : `{${key}}`),
});
/** The same for a word that takes one number. */
const gap = (name: string): number => `{${name}}` as unknown as number;

const pages = (say: typeof vi, privacy: typeof privacyIn.vi, legal: typeof words.vi) => ({
  locale: say.locale,
  privacy: {
    title: privacy.title, updated: privacy.updated('{date}'), date: POLICY_DATE, home: privacy.home,
    operatorFallback: privacy.operatorFallback, intro: privacy.intro('{operator}'),
    sections: privacy.sections(named(false)), sectionsEncrypted: privacy.sections(named(true)),
    proxy: privacy.proxy('{proxy}'), backups: privacy.backups('{backupDays}'),
    source: { heading: privacy.sourceHeading, lead: privacy.sourceLead },
    contact: {
      heading: privacy.contactHeading, lead: privacy.contactLead(gap('contactKeepDays')), body: privacy.contactBody,
      reply: privacy.contactReply, replyHint: privacy.contactReplyHint, send: privacy.contactSend, sent: privacy.contactSent,
    },
  },
  terms: { title: legal.terms.title, version: legal.terms.version('{date}'), intro: legal.terms.intro('{operator}'), sections: legal.terms.sections },
  removal: legal.removal,
  help: {
    title: say.help.title, lead: say.help.lead, thisDevice: say.help.thisDevice, home: say.help.home,
    web: say.help.web, linux: say.help.linux, android: say.help.android, iphone: say.help.iphone,
  },
  whatsNew: { title: say.whatsNew.title, lead: say.whatsNew.lead, version: say.whatsNew.version('{version}'), releases: say.whatsNew.releases },
});

export default { vi: pages(vi, privacyIn.vi, words.vi), en: pages(en as typeof vi, privacyIn.en, words.en) };
