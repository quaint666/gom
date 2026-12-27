import { expect, it } from 'vitest';
import { newIdentity } from '../../Scripts/keys/crypto.js';
import { createKeyStore } from '../../Scripts/keys/store.js';

const fresh = () => createKeyStore(indexedDB, `gom-keys-test-${crypto.randomUUID()}`);

// no requirement: the page's storage, which jsdom does not have
it('keeps each person\'s keys, bytes and all, until that person\'s are wiped', async () => {
  const store = fresh();
  const [mine, theirs] = [newIdentity(), newIdentity()];
  expect(await store.load('me')).toBeNull();
  await store.save({ userId: 'me', identity: mine });
  await store.save({ userId: 'them', identity: theirs });
  expect((await store.load('me'))!.identity).toEqual(mine);
  await store.wipe('me');
  expect(await store.load('me')).toBeNull();
  expect((await store.load('them'))!.identity).toEqual(theirs);
});

// no requirement: the page's storage; what goes with a person's keys (E2E-15, E2E-26) is this database being wiped
it('keeps each person’s chat values apart and wipes them with their keys', async () => {
  const store = fresh();
  await store.chats('me').put('key:c:1', new Uint8Array([1]));
  await store.chats('them').put('key:c:1', new Uint8Array([2]));
  await store.chats('other').put('pin:x', 'y');
  await store.wipe('me');
  expect(await store.chats('me').get('key:c:1')).toBeUndefined();
  await store.wipeOthers('them');
  expect(await store.chats('other').get('pin:x')).toBeUndefined();
  expect(await store.chats('them').get('key:c:1')).toEqual(new Uint8Array([2]));
});

it('E2E-106: drops one chat’s values and no other’s, though its name begins the same', async () => {
  const store = fresh();
  const mine = store.chats('me');
  const names = ['key:c:1', 'key:c:20', 'key:c:\u{1F600}', 'key:cc:1', 'key:', 'state:d:c', 'pin:c'];
  for (const name of names) await mine.put(name, name);
  await store.chats('them').put('key:c:1', 'theirs');
  await mine.drop('key:c:');
  expect(await Promise.all(names.map((name) => mine.get(name)))).toEqual([undefined, undefined, undefined, 'key:cc:1', 'key:', 'state:d:c', 'pin:c']);
  expect(await store.chats('them').get('key:c:1')).toBe('theirs');
});

// no requirement: keys made before chats were encrypted are in the storage's first form, which had no place for the chats' values
it('keeps the keys of a browser that has the storage of an earlier version', async () => {
  const name = `gom-keys-test-${crypto.randomUUID()}`;
  const identity = newIdentity();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('people', { keyPath: 'userId' }).put({ userId: 'me', identity }); };
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });
  const store = createKeyStore(indexedDB, name);
  expect((await store.load('me'))!.identity).toEqual(identity);
  await store.chats('me').put('key:c:1', 'x');
  expect(await store.chats('me').get('key:c:1')).toBe('x');
});

it('E2E-26: opening for one person removes every other person’s keys, and leaves theirs', async () => {
  const store = fresh();
  const mine = newIdentity();
  await store.save({ userId: 'me', identity: mine });
  for (const other of ['one', 'two']) await store.save({ userId: other, identity: newIdentity() });
  await store.wipeOthers('me');
  expect([await store.load('one'), await store.load('two')]).toEqual([null, null]);
  expect((await store.load('me'))!.identity).toEqual(mine);
});
