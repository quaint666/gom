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
