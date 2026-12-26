import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { newIdentity, toBase64, type Bytes } from '../Scripts/keys/crypto.js';
import { openBlob, sealBlob } from '../Scripts/e2e/blob.js';
import { CEILING, filesKey, openBox, sealBox, type FileRef } from '../Scripts/e2e/box.js';
import { cleanName } from '../Scripts/e2e/filename.js';
import { bound, messageKey, openMessage, openWithMessageKey, sealMessage, type Header } from '../Scripts/e2e/envelope.js';

/** The bytes both clients must make and read; the Android app runs the same file. */
const vectors = JSON.parse(readFileSync('../../tests/vectors/encrypted-files.json', 'utf8')) as {
  inputs: { fileKey: string; contentKey: string; deviceSeed: string; messageNonce: string; chat: string; sender: string; clientId: string; replyTo: string; keyNumber: number };
  blobs: { n: number; plainText?: string; length: number; sealed?: string; sha256: string; last24?: string }[];
  devicePublic: string; messageKey: string; filesKey: string; files: FileRef[];
  messages: { revision: number; text: string; boxNonce: string; box: string; plaintext: string; ciphertext: string; signature: string }[];
  reader: { ceiling: typeof CEILING; cases: { says: string; given: unknown; read: FileRef[] | null }[] };
  names: [string, string][];
};
const { inputs } = vectors;

const bytes = (hex: string): Bytes => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
const hex = (all: Uint8Array): string => [...all].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (all: Bytes): Promise<Bytes> => new Uint8Array(await crypto.subtle.digest('SHA-256', all));
/** The next random bytes asked for are these: a test's own key or nonce. */
const next = (value: string) => vi.spyOn(crypto, 'getRandomValues').mockImplementationOnce((into) => { (into as Uint8Array).set(bytes(value)); return into; });
const patterned = (n: number): Bytes => Uint8Array.from({ length: n }, (_, i) => i % 251);

const contentKey = bytes(inputs.contentKey);
const header = (revision = 0): Header => ({ chat: inputs.chat, sender: inputs.sender, clientId: inputs.clientId, replyTo: inputs.replyTo, keyNumber: inputs.keyNumber, revision });

describe('a sealed file', () => {
  // no requirement: that both clients make the same bytes (design §6.7)
  it('is the bytes of the shared vectors', async () => {
    for (const v of vectors.blobs) {
      next(inputs.fileKey);
      const plain = v.plainText === undefined ? patterned(v.n) : new TextEncoder().encode(v.plainText);
      const out = await sealBlob(plain);
      expect(out.sealed.length, String(v.n)).toBe(v.length);
      expect(hex(out.sha)).toBe(v.sha256);
      if (v.sealed !== undefined) expect(hex(out.sealed)).toBe(v.sealed);
      if (v.last24 !== undefined) expect(hex(out.sealed.slice(-24))).toBe(v.last24);
      expect(hex((await openBlob(out.sealed, out.key, out.sha, v.n))!)).toBe(hex(plain));
    }
  });

  it('E2E-73: has a key of its own each time, and shows nothing of the file', async () => {
    const plain = new TextEncoder().encode('chào '.repeat(20));
    const [one, two] = [await sealBlob(plain), await sealBlob(plain)];
    expect(hex(one.key)).not.toBe(hex(two.key));
    expect(hex(one.sealed)).not.toBe(hex(two.sealed));
    expect(new TextDecoder().decode(one.sealed)).not.toContain('chào');
  });

  it('E2E-74: is refused cut short, lengthened, altered, or when it is not the one the message names', async () => {
    const out = await sealBlob(patterned(70_000));
    const open = (sealed: Bytes, n = 70_000, named = out.sha) => openBlob(sealed, out.key, named, n);
    const altered = out.sealed.slice();
    altered[100]! ^= 1;
    for (const refused of [out.sealed.slice(0, -1), new Uint8Array([...out.sealed, 0]), altered]) expect(await open(refused)).toBeNull();
    // One byte more or less than was sealed: not a file with a byte missing or added.
    for (const n of [69_999, 70_001]) expect(await open(out.sealed, n)).toBeNull();
    expect(await open(out.sealed, 70_000, await sha(new Uint8Array(1)))).toBeNull();
    expect(await openBlob(out.sealed, new Uint8Array(32), out.sha, 70_000)).toBeNull();
    expect(await open(out.sealed)).not.toBeNull();
  });

  // The hash and length agree with what is given in these, so only the chunks themselves can tell.
  it('E2E-74: is refused with its chunks moved about or its end left off, whatever hash comes with it', async () => {
    const out = await sealBlob(patterned(2 * 65_536));
    const [first, second] = [out.sealed.slice(0, 65_552), out.sealed.slice(65_552)];
    const swapped = new Uint8Array([...second, ...first]);
    expect(await openBlob(swapped, out.key, await sha(swapped), 2 * 65_536)).toBeNull();
    expect(await openBlob(first, out.key, await sha(first), 65_536)).toBeNull();
  });

  it('E2E-74: nothing of no length is sealed or opened', async () => {
    await expect(sealBlob(new Uint8Array(0))).rejects.toThrow();
    expect(await openBlob(new Uint8Array(0), new Uint8Array(32), await sha(new Uint8Array(0)), 0)).toBeNull();
  });
});

describe('a message’s list of files', () => {
  // no requirement: that both clients make the same bytes (design §6.7)
  it('is sealed, signed and opened as the shared vectors say', async () => {
    expect(hex(await filesKey(contentKey, inputs.sender, inputs.clientId))).toBe(vectors.filesKey);
    expect(hex(await messageKey(contentKey, inputs.sender, inputs.clientId))).toBe(vectors.messageKey);
    for (const v of vectors.messages) {
      next(v.boxNonce);
      const box = await sealBox(contentKey, header(v.revision), vectors.files);
      expect(hex(Uint8Array.from(atob(box), (c) => c.charCodeAt(0)))).toBe(v.box);
      expect(JSON.stringify({ v: 1, text: v.text, box })).toBe(v.plaintext);
      next(inputs.messageNonce);
      const sealed = await sealMessage(contentKey, header(v.revision), { text: v.text, box }, bytes(inputs.deviceSeed));
      expect(hex(sealed.ciphertext)).toBe(v.ciphertext);
      expect(hex(sealed.signature)).toBe(v.signature);
      expect(await openMessage(contentKey, header(v.revision), sealed, bytes(vectors.devicePublic))).toEqual({ text: v.text, box });
      expect(await openBox(contentKey, header(v.revision), box)).toEqual(vectors.files);
    }
  });

  it('E2E-79: the key a report carries opens the words and not the list of files', async () => {
    const box = await sealBox(contentKey, header(), vectors.files);
    const sealed = await sealMessage(contentKey, header(), { text: 'xấu', box }, newIdentity().deviceSecret);
    const reported = await messageKey(contentKey, inputs.sender, inputs.clientId);
    expect(await openWithMessageKey(reported, header(), sealed.ciphertext)).toEqual({ text: 'xấu', box });
    const whole = Uint8Array.from(atob(box), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', reported, 'AES-GCM', false, ['decrypt']);
    // Bound as the list itself is, so only the key can be what is wrong.
    await expect(crypto.subtle.decrypt({ name: 'AES-GCM', iv: whole.slice(0, 12), additionalData: bound(header()) }, key, whole.slice(12))).rejects.toThrow();
    expect(await openBox(reported, header(), box)).toBeNull();
  });

  it('E2E-98: is nothing when it does not open or is not a list, so no file of the message can be opened', async () => {
    expect(await openBox(contentKey, header(), 'not a box')).toBeNull();
    expect(await openBox(contentKey, header(), await sealBox(contentKey, header(), 'no list' as unknown as FileRef[]))).toBeNull();
  });

  it('E2E-49: opens only for the message it was sealed for', async () => {
    const box = await sealBox(contentKey, header(), vectors.files);
    for (const change of [{ chat: 'd' }, { sender: 't' }, { clientId: 'm2' }, { replyTo: 'r' }, { keyNumber: 4 }, { revision: 1 }])
      expect(await openBox(contentKey, { ...header(), ...change }, box)).toBeNull();
    expect(await openBox(contentKey, header(), 'not a box')).toBeNull();
  });

  for (const { says, given, read } of vectors.reader.cases) {
    it(`E2E-99: reads only what Gom knows, up to the format’s ceiling: ${says}`, async () => {
      const box = await sealBox(contentKey, header(), given as FileRef[]);
      expect(await openBox(contentKey, header(), box)).toEqual(read);
    });
  }

  it('E2E-99: holds at most the format’s own number of files, whatever a message may carry today', async () => {
    expect(CEILING).toEqual(vectors.reader.ceiling);
    expect(CEILING).toEqual({ files: 100, bytes: 268_435_456, pixels: 60_000_000, frames: 1000, framePixels: 150_000_000 });
    const many = Array.from({ length: 101 }, (_, i) => ({ ...vectors.files[0]!, id: `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000` }));
    // The page's own sending limits are far lower: they are not asked.
    document.body.dataset['limits'] = JSON.stringify({ attachments: 1, imageBytes: 1, videoBytes: 1, fileBytes: 1, posterBytes: 1 });
    const read = await openBox(contentKey, header(), await sealBox(contentKey, header(), many));
    expect(read!.map((f) => f.id)).toEqual(many.slice(0, 100).map((f) => f.id));
  });

  it('E2E-75: a received name is cleaned of paths, hidden marks and excess, never cut inside a letter', async () => {
    for (const [given, cleaned] of vectors.names) expect(cleanName(given), JSON.stringify(given)).toBe(cleaned);
    const box = await sealBox(contentKey, header(), [{ ...vectors.files[0]!, name: '../a\u202eb.pdf' }]);
    expect((await openBox(contentKey, header(), box))![0]!.name).toBe('ab.pdf');
  });

  // no requirement: the key and the box travel as base64, which the reader checks the length of
  it('takes keys as base64 of 32 bytes', () => {
    expect(vectors.files[0]!.k).toBe(toBase64(bytes(inputs.fileKey)));
  });
});
