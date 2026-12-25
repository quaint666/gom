/** notice.js: what the service worker (`sw.js`) loads to show an encrypted message's words. */
import { createKeyStore } from '../keys/store.js';
import { createNotice } from './notice.js';

(self as unknown as { gomNotice: unknown }).gomNotice = createNotice((address) => fetch(address), createKeyStore());
