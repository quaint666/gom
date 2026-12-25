/** What the web's chat keys must share with any other MLS library, the Android app's among them (docs/encryption.md §10). */
import { ed25519 } from '@noble/curves/ed25519.js';
import { decode, mlsMessageDecoder, wireformats } from 'ts-mls';
import { describe, expect, it } from 'vitest';
import * as mls from '../Scripts/e2e/mls.js';

const secret = ed25519.utils.randomSecretKey();
const self: mls.Self = {
  userId: 'alice', deviceId: 'phone', deviceSecret: secret as mls.Self['deviceSecret'],
  devicePublic: ed25519.getPublicKey(secret) as mls.Self['devicePublic'], certificate: new Uint8Array(64),
};

async function published() {
  const message = decode(mlsMessageDecoder, (await mls.newPackage(self)).published);
  if (message === undefined || message.wireformat !== wireformats.mls_key_package) throw new Error('not a key package');
  return message.keyPackage;
}

// no requirements in this file: the suite and shims other MLS libraries must agree with (docs/encryption.md §10); no line names them
describe('the MLS suite', () => {
  it('is the draft standard one, MLS_128_MLKEM768X25519_AES128GCM_SHA256_Ed25519', async () => {
    expect(mls.SUITE).toBe(0x0010);
    expect((await published()).cipherSuite).toBe(0x0010);
  });

  // The expected bytes are what OpenMLS 0.10.0 derives from the same input.
  it("derives a key pair as the draft does, not as ts-mls's own suite does", async () => {
    const { hpke } = await mls.cipherSuite();
    const { publicKey } = await hpke.deriveKeyPair(new Uint8Array(32).fill(7));
    const bytes = await hpke.exportPublicKey(publicKey);
    expect(Array.from(bytes.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('')).toBe('7d9cbc1305c3b9e5');
  });

  it('lets a key package live 83 days, within the 84 OpenMLS allows', async () => {
    const message = (await published()).leafNode;
    if (!('lifetime' in message)) throw new Error('not a key package leaf');
    expect(message.lifetime.notAfter - message.lifetime.notBefore).toBe(83n * 86_400n);
  });

  // ts-mls adds random GREASE values by default, so one package would often pass by luck.
  it('writes no extensions into a key package, which OpenMLS would refuse', async () => {
    for (let i = 0; i < 30; i++) expect((await published()).extensions).toEqual([]);
  });
});
