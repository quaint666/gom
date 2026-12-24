/**
 * Linking a device by QR code, in its own file (link.js), loaded only when a code is to be shown or scanned, so no other page
 * carries the sealing and QR libraries. The screens in the main script import these types and load this at the address on the
 * page (`data-link-script`).
 */
export * from './camera.js';
export * from './receive.js';
export * from './send.js';
