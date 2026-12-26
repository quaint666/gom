/** This browser's keys, per person, in IndexedDB. Plain bytes: the signing code reads them (docs/encryption.md §3). */
import type { Identity } from './crypto.js';
import type { SetUpBody } from './flow.js';

export interface Kept {
  userId: string;
  identity: Identity;
  /** A first setup the server has not confirmed: these exact bytes are sent again, never sealed anew. */
  pending?: SetUpBody;
  /** While `pending`: the keys held before, not thrown away until the new ones are in place. */
  old?: Identity;
  /** Keys made to replace these, sent and not yet known to be taken. */
  next?: Identity;
  /** The server no longer holds these keys' account key: kept, and used for nothing (E2E-25). */
  aside?: boolean;
}

export interface KeyStore {
  load(userId: string): Promise<Kept | null>;
  save(kept: Kept): Promise<void>;
  wipe(userId: string): Promise<void>;
  /** Everyone's but this person's: a browser holds one person's keys (E2E-26). */
  wipeOthers(userId: string): Promise<void>;
}

/** What each person's encrypted chats keep (group state, content keys, pinned account keys); it is wiped with their keys. */
export interface ChatBoxes { chats(userId: string): Box }

/** Named values of one person. */
export interface Box {
  get<T>(name: string): Promise<T | undefined>;
  put(name: string, value: unknown): Promise<void>;
  /** Removes every value whose name starts so. */
  drop(prefix: string): Promise<void>;
}

const DATABASE = 'gom-keys';
const PEOPLE = 'people';
/** Keyed by [person, name], so that one person's can be dropped together. */
const CHATS = 'chats';

export function createKeyStore(factory: IDBFactory = indexedDB, database = DATABASE): KeyStore & ChatBoxes {
  const open = () => new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(database, 2);
    request.onupgradeneeded = (e) => {
      if (e.oldVersion < 1) request.result.createObjectStore(PEOPLE, { keyPath: 'userId' });
      request.result.createObjectStore(CHATS);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  /** One transaction: resolved once it is written, not merely asked for. */
  async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>, of = PEOPLE): Promise<T> {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(of, mode);
        const request = act(tx.objectStore(of));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  /** Every [userId, name]: an array sorts after any string. */
  const theirs = (userId: string) => IDBKeyRange.bound([userId], [userId, []]);
  const wipe = async (userId: string) => {
    await run('readwrite', (p) => p.delete(userId));
    await run('readwrite', (c) => c.delete(theirs(userId)), CHATS);
  };

  return {
    load: async (userId) => (await run('readonly', (p) => p.get(userId) as IDBRequest<Kept | undefined>)) ?? null,
    save: async (kept) => { await run('readwrite', (p) => p.put(kept)); },
    wipe,
    wipeOthers: async (userId) => {
      for (const other of await run('readonly', (p) => p.getAllKeys())) if (other !== userId) await wipe(other as string);
      for (const key of await run('readonly', (c) => c.getAllKeys(), CHATS)) {
        const [other] = key as [string, string];
        if (other !== userId) await run('readwrite', (c) => c.delete(key), CHATS);
      }
    },
    chats: (userId) => ({
      get: <T>(name: string) => run('readonly', (c) => c.get([userId, name]) as IDBRequest<T | undefined>, CHATS),
      put: async (name, value) => { await run('readwrite', (c) => c.put(value, [userId, name]), CHATS); },
      drop: async (prefix) => { await run('readwrite', (c) => c.delete(IDBKeyRange.bound([userId, prefix], [userId, `${prefix}\uffff`])), CHATS); },
    }),
  };
}
