/**
 * The words asked at the terms gate, in both languages, taken from where the pages take them. Not part of any page: build.mjs
 * writes them to wwwroot/terms-words.json, which the server gives to a client without a page (GET /api/client, PLT-36).
 */
import { en } from '../strings/en.js';
import { vi } from '../strings/vi.js';
import { words } from './termswords.js';

const gate = ({ terms }: typeof words.vi, say: typeof vi) => ({
  gateTitle: terms.gateTitle, gateLead: terms.gateLead, agree: say.terms.agree, transfer: say.terms.transfer, read: say.terms.read,
  accept: terms.accept, deleteInstead: terms.deleteInstead,
});

export default { vi: gate(words.vi, vi), en: gate(words.en, en) };
