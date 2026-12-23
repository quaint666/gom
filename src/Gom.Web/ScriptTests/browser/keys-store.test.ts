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
