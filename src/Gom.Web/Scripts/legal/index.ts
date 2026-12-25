// The screens few people open (a report, the owner's reports, the privacy page), in a file of their own (legal.js): every page loads the page script.
export { openReport } from './report.js';
export { mountReports } from './reports.js';
export { mountDeleteAccount, mountTerms, showTermsGate } from './terms.js';
export { mountPrivacy } from '../pages/privacy.js';
