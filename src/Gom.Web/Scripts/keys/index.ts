/**
 * The keys' own file (keys.js), loaded only when encryption is switched on, so pages do not carry the signing library. The screens
 * in the main script import these types and load this at the address on the page (`data-keys-script`).
 */
export * from './flow.js';
export { createKeyStore } from './store.js';
