import { describe, expect, it } from 'vitest';
import { fromBase64, newIdentity, toBase64, type Bytes } from '../Scripts/keys/crypto.js';
import { bound, messageKey, openMessage, openWithMessageKey, sealMessage, type Header } from '../Scripts/e2e/envelope.js';

const key = new Uint8Array(32).fill(7) as Bytes;
const header: Header = { chat: 'c', sender: 's', clientId: 'm1', replyTo: '', keyNumber: 1, revision: 0 };
const me = newIdentity();
const seal = (h = header, text = 'chào bạn') => sealMessage(key, h, { text }, me.deviceSecret);

describe('an encrypted message', () => {
  it('E2E-48: opens for whoever holds the chat’s key, and shows no words without it', async () => {
    const sealed = await seal();
    expect(await openMessage(key, header, sealed, me.devicePublic)).toEqual({ text: 'chào bạn' });
    expect(new TextDecoder().decode(sealed.ciphertext)).not.toContain('chào');
    expect(await openMessage(new Uint8Array(32) as Bytes, header, sealed, me.devicePublic)).toBeNull();
  });

  it('E2E-48: is refused when anything about it was changed, or another device signed it', async () => {
    const sealed = await seal();
    const changed: Partial<Header>[] = [{ chat: 'd' }, { sender: 't' }, { clientId: 'm2' }, { replyTo: 'r' }, { keyNumber: 2 }, { revision: 1 }];
    for (const change of changed) expect(await openMessage(key, { ...header, ...change }, sealed, me.devicePublic)).toBeNull();
    const ciphertext = sealed.ciphertext.slice();
    ciphertext[ciphertext.length - 1]! ^= 1;
    expect(await openMessage(key, header, { ...sealed, ciphertext }, me.devicePublic)).toBeNull();
    expect(await openMessage(key, header, sealed, newIdentity().devicePublic)).toBeNull();
  });

  // no requirement: the server opens a reported message from the same bytes (tests/Gom.Tests/EncryptedMessageTests.cs)
  it('opens the fixed bytes the server’s test opens', async () => {
    const fixed: Header = { chat: '11111111-1111-1111-1111-111111111111', sender: '22222222-2222-2222-2222-222222222222', clientId: '33333333-3333-3333-3333-333333333333', replyTo: '', keyNumber: 1, revision: 0 };
    const words = fromBase64('vHfwbE9xVYYbPzQXT+jFFrnwC5qi2TvsOSv4N+l7NrpSU0oBIPHld3c1z6aqQbPE0Q0q3HeJcd8=');
    const forIt = await messageKey(key, fixed.sender, fixed.clientId);
    expect(toBase64(forIt)).toBe('dYYffnkrezy526Z7XyN+6w3XixDCfjhq8mnpqb7smBw=');
    expect(await openWithMessageKey(forIt, fixed, words)).toEqual({ text: 'chào Bình' });
  });

  it('E2E-47: one message’s key opens that message and no other', async () => {
    const [one, two] = [await seal(), await seal({ ...header, clientId: 'm2' }, 'khác')];
    const forOne = await messageKey(key, 's', 'm1');
    expect(toBase64(forOne)).not.toBe(toBase64(await messageKey(key, 's', 'm2')));
    expect(await openWithMessageKey(forOne, header, one.ciphertext)).toEqual({ text: 'chào bạn' });
    expect(await openWithMessageKey(forOne, { ...header, clientId: 'm2' }, two.ciphertext)).toBeNull();
  });

  it('E2E-49: only the words or the sticker Gom knows are read from what was sealed', async () => {
    const odd = await sealMessage(key, header, { text: 'a', extra: '<img>' } as never, me.deviceSecret);
    expect(await openMessage(key, header, odd, me.devicePublic)).toEqual({ text: 'a' });
    for (const content of [{ html: 'x' }, { text: 1 }, { text: 'a', sticker: 'b' }, { text: 'a'.repeat(16_001) }]) {
      const sealed = await sealMessage(key, header, content as never, me.deviceSecret);
      expect(await openMessage(key, header, sealed, me.devicePublic)).toBeNull();
    }
  });

  /** What a sender's device could put under the seal: any text at all, sealed and signed as it should be. */
  async function said(json: string) {
    const nonce = new Uint8Array(12);
    const own = await crypto.subtle.importKey('raw', await messageKey(key, 's', 'm1'), 'AES-GCM', false, ['encrypt']);
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: bound(header) }, own, new TextEncoder().encode(json)));
    return openWithMessageKey(await messageKey(key, 's', 'm1'), header, new Uint8Array([...nonce, ...sealed]));
  }

  // The same cases as the Android app's (SealedFormatsTest.kt), so that neither shows what the other does not.
  it('E2E-49: words and stickers are read up to their limits and no further, and anything not Gom’s form is refused', async () => {
    const x = (n: number) => 'x'.repeat(n);
    expect(await said('{"v":1,"text":"a\\/b \\"c\\"\\n","html":"<b>","box":2}')).toEqual({ text: 'a/b "c"\n' });
    expect(await said('{"v":1,"sticker":"wave","url":"x"}')).toEqual({ sticker: 'wave' });
    expect(await said(`{"v":1,"text":"${x(16_000)}"}`)).toEqual({ text: x(16_000) });
    expect(await said(`{"v":1,"sticker":"${x(64)}"}`)).toEqual({ sticker: x(64) });
    for (const refused of ['{"v":2,"text":"a"}', '{"v":"1","text":"a"}', '{"text":"a"}', '{"v":1}', '{"v":1,"text":1}', '{"v":1,"sticker":["wave"]}',
      '{"v":1,"text":"a","sticker":"wave"}', '{"v":1,"text":"a","sticker":null}', `{"v":1,"text":"${x(16_001)}"}`, `{"v":1,"sticker":"${x(65)}"}`,
      '{"v":1,"text":"a"} x', '{"v":1,"text":a}', '{"v":1,"text":"a",}', 'null', '"a"', '1', '[]', '']) expect(await said(refused), refused.slice(0, 40)).toBeNull();
  });
});
