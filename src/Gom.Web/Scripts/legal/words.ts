import { language } from '../say.js';
import { en, vi } from '../strings/reports.js';

/** The words of the screens in legal.js (the owner's reports), kept out of the page script, which every page loads. */
export const words: { reports: typeof vi } = { reports: language === 'en' ? en : vi };
