/** This browser's keys, per person, in IndexedDB. Plain bytes: the signing code reads them (docs/encryption.md §3). */
import type { Identity } from './crypto.js';
import type { SetUpBody } from './flow.js';

export interface Kept {
  userId: string;
  identity: Identity;
  /** A first setup the server has not confirmed: these exact bytes are sent again, never sealed anew. */
  pending?: SetUpBody;
}

export interface KeyStore {
  load(userId: string): Promise<Kept | null>;
  save(kept: Kept): Promise<void>;
  wipe(userId: string): Promise<void>;
}

const DATABASE = 'gom-keys';
const PEOPLE = 'people';

export function createKeyStore(factory: IDBFactory = indexedDB, database = DATABASE): KeyStore {
  const open = () => new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(database, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(PEOPLE, { keyPath: 'userId' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  /** One transaction: resolved once it is written, not merely asked for. */
  async function run<T>(mode: IDBTransactionMode, act: (people: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(PEOPLE, mode);
        const request = act(tx.objectStore(PEOPLE));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  return {
    load: async (userId) => (await run('readonly', (p) => p.get(userId) as IDBRequest<Kept | undefined>)) ?? null,
    save: async (kept) => { await run('readwrite', (p) => p.put(kept)); },
    wipe: async (userId) => { await run('readwrite', (p) => p.delete(userId)); },
  };
}
