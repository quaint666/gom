/**
 * The formats both clients must read of each other, against fixed bytes: what is kept on the server for a person's other devices,
 * and what one device seals to another. The Android app holds the same bytes (VaultTest.kt, KeyFlowsTest.kt, handover.rs,
 * link.rs), so a change on either side fails a test on that side.
 */
import { Aes256Gcm, CipherSuite, HkdfSha256 } from '@hpke/core';
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519';
import { ed25519 } from '@noble/curves/ed25519.js';
import { describe, expect, it, vi } from 'vitest';
import { encryptionKey, givable, openKey, sealKey } from '../Scripts/e2e/handover.js';
import { decodeList, encodeList, LIST } from '../Scripts/e2e/list.js';
import { createPins, merge } from '../Scripts/e2e/pins.js';
import { openRow, sealRow } from '../Scripts/e2e/rows.js';
import { approve, current, vouchedBy, type Pin } from '../Scripts/e2e/trust.js';
import { safetyNumber } from '../Scripts/e2e/safety.js';
import { certify, fromBase64, newIdentity, open, seal, toBase64, type Bytes } from '../Scripts/keys/crypto.js';
import { newRecoveryKey, parseRecoveryKey } from '../Scripts/keys/recovery.js';
import { sealKeys } from '../Scripts/link/seal.js';
import { box } from './e2e-harness.js';
import { ok } from './helpers.js';

const all = (length: number, value: number) => new Uint8Array(length).fill(value) as Bytes;
const text = (value: string) => new TextEncoder().encode(value);
/** The next random bytes asked for are these, one value for each time. */
const nonces = (...values: number[]) => {
  const spy = vi.spyOn(crypto, 'getRandomValues');
  for (const value of values) spy.mockImplementationOnce((into) => { (into as Uint8Array).fill(value); return into; });
};

describe('the backup a recovery key opens', () => {
  const KEY = '000G-40R4-0M30-E209-185G-R38E-1W81-24GK-2GAH-C5RR-34D1-P70X-3RFJ-0892-4CJ2-A9H7';
  const WRAPPED = 'AwMDAwMDAwMDAwMDNyMcX5ak60kSJ/39poqGtOgoSojB3hWlc7M17FS+xXWiIOAeKWYusn+KfAXBc+AA';
  const DATA = 'BAQEBAQEBAQEBAQEf26nLMR6vHj8PbSPwy1t7X7L+/Ogaso+/INpnIn6WJxw/2dkjzJDHEyI93CiH72s4+tc97hVQLFpdHTVaQe9ljttE55p0HJpe0utr09cWzCMgmKVF4DjSn7dxL+Ovz2UfUmEqw==';

  // no requirement: that both clients make the same bytes, so that a key saved on the phone opens here (docs/encryption.md §6)
  it('is written as the Android app reads it, and read as it writes it', async () => {
    expect(newRecoveryKey((n) => Uint8Array.from({ length: n }, (_, i) => i))).toBe(KEY);
    const recovery = parseRecoveryKey(KEY)!;
    expect(await open(recovery, 'u1', { wrappedKey: fromBase64(WRAPPED), data: fromBase64(DATA) })).toEqual({ backupKey: all(32, 2), accountSecret: all(32, 1) });
    nonces(3, 4);
    const made = await seal(recovery, 'u1', all(32, 2), all(32, 1));
    expect([toBase64(made.wrappedKey), toBase64(made.data)]).toEqual([WRAPPED, DATA]);
  });
});

describe('what the server keeps for a person’s other devices', () => {
  const ROW = 'CQkJCQkJCQkJCQkJ1I4it3jgetu4R5Ep9DrBhTLYwh/SspNdqpFNi8rOPkdy/knmsZmu0MZNy7A82F9w';
  const PIN = 'CQkJCQkJCQkJCQkJqKtO1QbFR/7ecsAb0RHk9FCtrH680PB4l+I4+ajlGyWOS1WJYXjN6foxFiKH/OP/QRtoK3LmzqP0QbIYLsxhiqBud8Y53x20oXkfYuV/b01p2xqYPWU5xYKr';

  it('E2E-32: a content key is the bytes the phone keeps, and opens for its own person, chat and number alone', async () => {
    nonces(9);
    expect(await sealRow(all(32, 5), 'person-a', 'chat-1', 3, all(32, 7))).toBe(ROW);
    expect(await openRow(all(32, 5), 'person-a', 'chat-1', 3, ROW)).toEqual(all(32, 7));
    for (const [key, person, chat, number] of [[6, 'person-a', 'chat-1', 3], [5, 'person-b', 'chat-1', 3], [5, 'person-a', 'chat-2', 3], [5, 'person-a', 'chat-1', 4]] as const)
      expect(await openRow(all(32, key), person, chat, number, ROW)).toBeNull();
    for (const broken of ['', '***', ROW.slice(0, 16)]) expect(await openRow(all(32, 5), 'person-a', 'chat-1', 3, broken)).toBeNull();
  });

  const pinsOf = (rows: { about: string; sealed: string }[]) => {
    const kept = box();
    const api = { keptPins: async () => ok({ pins: rows }), keepPin: async () => ok(undefined) };
    return { kept, pins: createPins({ api: api as never, identity: { ...newIdentity(), backupKey: all(32, 5) }, userId: 'person-a', box: kept }) };
  };
  const pin = { key: 'a2V5', verified: true, earlier: ['b2xk'], mark: 2, chat: 'chat-1' };

  it('E2E-60: a pin is the bytes the phone keeps, and one about someone else is passed over', async () => {
    const writer = pinsOf([]).pins;
    nonces(9, 9);
    expect(await writer.seal('person-b', pin)).toBe(PIN);
    // A waiting key is this device's to find again, and is not shared.
    expect(await writer.seal('person-b', { ...pin, waiting: 'bmV3' })).toBe(PIN);
    const { pins } = pinsOf([{ about: 'person-c', sealed: PIN }, { about: 'person-b', sealed: PIN }]);
    expect(await pins.pin('person-b')).toEqual(pin);
    expect(await pins.pin('person-c')).toBeUndefined();
    // Who the other one of the chat is comes with it (E2E-70).
    expect(await pins.peer('chat-1')).toBe('person-b');
  });
});

describe('what this device tells the server of another person', () => {
  it('E2E-60: goes once, again only when it changed or did not arrive, and never about the person themselves before they had other keys', async () => {
    const sent: [string, boolean][] = [];
    let there = false;
    const api = { keptPins: async () => ok({ pins: [] }), keepPin: async (about: string) => { sent.push([about, there]); return there ? ok(undefined) : { ok: false, status: 0, error: 'network' }; } };
    const pins = createPins({ api: api as never, identity: newIdentity(), userId: 'person-a', box: box() });
    const pin: Pin = { key: 'a2V5', verified: false, earlier: [] };
    await pins.save('person-b', pin);
    there = true;
    for (let i = 0; i < 2; i++) await pins.save('person-b', pin);
    await pins.save('person-b', { ...pin, verified: true, mark: 1 });
    await pins.save('person-a', pin);
    await pins.save('person-a', { ...pin, earlier: ['b2xk'] });
    expect(sent).toEqual([['person-b', false], ['person-b', true], ['person-b', true], ['person-a', true]]);
  });
});

describe('the number two people compare', () => {
  it('E2E-57: is the one the phone shows, whichever side reads it', async () => {
    const [a, b] = [{ id: 'person-a', key: 'a2V5QQ==' }, { id: 'person-b', key: 'a2V5Qg==' }];
    const phone = '99341 09761 46711 56813 25270 22850 46378 55979 62469 53596 69114 71729';
    expect(await safetyNumber(a, b)).toBe(phone);
    expect(await safetyNumber(b, a)).toBe(phone);
  });
});

describe('earlier keys handed to another person', () => {
  const PUBLIC = 'H99L0nQESYxtCb9WhtkSQYBp/r3SI7QzgB8/b6xPfyc=';
  const SEALED = '6t3Ktt4bFVlHJtUuIHIHQrNmRB6uILu9AQIVa0CI6DwFovuI3hUqEEROLn1tAZhBitfYJF9B4YnG9LjGFatFrEDnG8UDnHQPCT/26RrlCCc=';
  /** Each part behind its length, written out here. */
  const parts = (...values: string[]) => Uint8Array.from(values.flatMap((v) => [0, 0, 0, text(v).length, ...text(v)]));
  const row = { chat: 'chat-1', to: 'person-b', number: 3 };
  const device = all(32, 8);
  const devicePublic = ed25519.getPublicKey(device);
  const signed = (sealed: string) => ed25519.sign(parts('gom/handover/v1', 'chat-1', 'person-b', '3', sealed), device);

  it('E2E-54: the account’s encryption key is the phone’s, certified by the account key', async () => {
    const published = await encryptionKey(all(32, 1), 'person-b');
    expect(published.publicKey).toBe(PUBLIC);
    expect(ed25519.verify(fromBase64(published.certificate), parts('gom/encryption-key/v1', 'person-b', PUBLIC), ed25519.getPublicKey(all(32, 1)))).toBe(true);
  });

  it('E2E-56: a key the phone would open opens here, for its own chat, person and number alone', async () => {
    const sealed = fromBase64(SEALED);
    const take = (r = row, signature: Uint8Array = signed(SEALED), secret = 1, by = devicePublic) => openKey(all(32, secret), r, sealed, signature, by);
    expect(await take()).toEqual(all(32, 7));
    for (const other of [{ ...row, chat: 'chat-2' }, { ...row, to: 'person-c' }, { ...row, number: 4 }]) expect(await take(other)).toBeNull();
    expect(await take(row, new Uint8Array(64))).toBeNull();
    expect(await take(row, signed(SEALED), 2)).toBeNull();
    expect(await take(row, signed(SEALED), 1, ed25519.getPublicKey(all(32, 9)))).toBeNull();
  });

  it('E2E-56: a key sealed here opens for that person’s account alone, and is signed by this device', async () => {
    const made = await sealKey(fromBase64(PUBLIC), row, all(32, 3), device);
    expect(await openKey(all(32, 1), row, made.sealed, made.signature, devicePublic)).toEqual(all(32, 3));
    expect(made.sealed.length).toBe(80);
    expect(made.signature).toEqual(signed(toBase64(made.sealed)));
  });

  // Each condition on its own is enough to give nothing.
  it('E2E-56: nothing is given to one whose key was replaced, waits, or was never certified', async () => {
    const account = all(32, 1);
    const { publicKey, certificate } = await encryptionKey(account, 'person-b');
    const key = toBase64(ed25519.getPublicKey(account));
    const person = { id: 'person-b', accountKey: key, retiredKeys: [], devices: [], encryptionKey: publicKey, encryptionCertificate: certificate };
    const seen = { key, verified: false, earlier: [] };
    expect(givable(person, seen, fromBase64)).toEqual(fromBase64(PUBLIC));
    expect(givable(person, undefined, fromBase64)).toBeNull();
    expect(givable(person, { ...seen, waiting: 'x' }, fromBase64)).toBeNull();
    expect(givable(person, { ...seen, earlier: ['x'] }, fromBase64)).toBeNull();
    expect(givable({ ...person, retiredKeys: [{ publicKey: 'x' }] }, seen, fromBase64)).toBeNull();
    expect(givable({ ...person, encryptionKey: null }, seen, fromBase64)).toBeNull();
    expect(givable({ ...person, encryptionCertificate: null }, seen, fromBase64)).toBeNull();
    expect(givable({ ...person, id: 'person-c' }, seen, fromBase64)).toBeNull();
    expect(givable({ ...person, encryptionCertificate: '***' }, seen, fromBase64)).toBeNull();
  });
});

describe('the keys on their way to another device of the same person', () => {
  it('E2E-22: are sealed as the phone opens them: bound to the person and the request, the account key first', async () => {
    const suite = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });
    const pair = await suite.kem.deriveKeyPair(all(32, 7).buffer);
    const publicKey = new Uint8Array(await suite.kem.serializePublicKey(pair.publicKey));
    // What the phone's library makes of the same seed (link.rs).
    expect(Array.from(publicKey, (b) => b.toString(16).padStart(2, '0')).join('')).toBe('5fd47633b5e43fca7bad1bfbe424feacb175d9d4d4a30f166dbd30636f0b446b');
    const sealed = await sealKeys(publicKey, 'u1', 'r1', { accountSecret: all(32, 1), backupKey: all(32, 2) });
    const opened = async (info: string) => {
      const context = await suite.createRecipientContext({ recipientKey: pair.privateKey, enc: sealed.slice(0, 32).buffer, info: text(info).buffer as ArrayBuffer });
      return new Uint8Array(await context.open(sealed.slice(32).buffer));
    };
    expect(await opened('gom/link/v1\nu1\nr1')).toEqual(new Uint8Array([...all(32, 1), ...all(32, 2)]));
    await expect(opened('gom/link/v1\nu1\nr2')).rejects.toThrow();
  });
});

describe('whose a device is', () => {
  it('E2E-44: only one certified under one of the keys given, and none for a key or certificate that is not one', () => {
    const [account, other, device] = [newIdentity(), newIdentity(), newIdentity()];
    const leaf = { userId: 'person-a', deviceId: device.deviceId, publicKey: device.devicePublic, certificate: certify(account.accountSecret, 'person-a', device.deviceId, device.devicePublic) };
    const [right, wrong] = [toBase64(account.accountPublic), toBase64(other.accountPublic)];
    expect(vouchedBy(leaf, [right])).toBe(true);
    expect(vouchedBy(leaf, [wrong, right])).toBe(true);
    for (const keys of [[], [wrong], ['***'], [''], [toBase64(all(31, 1))], [toBase64(all(32, 0))]]) expect(vouchedBy(leaf, keys), keys.join()).toBe(false);
    for (const change of [{ userId: 'person-b' }, { deviceId: other.deviceId }, { publicKey: other.devicePublic }, { certificate: new Uint8Array(64) }, { certificate: new Uint8Array(0) }])
      expect(vouchedBy({ ...leaf, ...change }, [right])).toBe(false);
  });
});

describe('whether new messages may be sealed to a device', () => {
  const [account, device] = [newIdentity(), newIdentity()];
  const key = toBase64(account.accountPublic);
  const leaf = { userId: 'person-a', deviceId: device.deviceId, publicKey: device.devicePublic, certificate: certify(account.accountSecret, 'person-a', device.deviceId, device.devicePublic) };
  const listed = { id: device.deviceId, publicKey: '', certificate: '', live: true };
  const person = { id: 'person-a', accountKey: key, retiredKeys: [], devices: [listed] };
  const pin: Pin = { key, verified: false, earlier: [] };

  // Five conditions: with all of them it may; each one missing is enough that it may not.
  it.each([
    ['all hold', person, pin, true],
    ['not someone of this chat', undefined, pin, false],
    ['someone this device never met', person, undefined, false],
    ['a changed key of theirs waits', person, { ...pin, waiting: 'x' }, false],
    ['their key is another now, and this one an earlier', person, { ...pin, key: toBase64(all(32, 1)), earlier: [key] }, false],
    ['the device was removed', { ...person, devices: [{ ...listed, live: false }] }, pin, false],
    ['the server lists another device only', { ...person, devices: [{ ...listed, id: 'another' }] }, pin, false],
  ])('E2E-46: %s', (_, who, known, may) => { expect(current(leaf, who, known)).toBe(may); });

  it('E2E-60: approving a waiting key counts as one of the person’s own marks, so an older copy cannot undo it', () => {
    const before: Pin = { key: 'old', verified: true, earlier: [], waiting: 'new' };
    const taken = approve(before);
    expect(taken).toEqual({ key: 'new', verified: false, earlier: ['old'], mark: 1 });
    expect(approve({ ...before, mark: 4 }).mark).toBe(5);
    expect(merge(taken, { key: 'old', verified: true, earlier: [] })).toMatchObject({ key: 'new', verified: false });
    expect(approve(taken)).toEqual(taken);
  });
});

describe('two copies of what is known of a person', () => {
  const [old, now, next] = ['old', 'now', 'next'];
  const pin = (key: string, over: Partial<Pin> = {}): Pin => ({ key, verified: false, earlier: [], ...over });

  // [this device's, the server's row, whose is kept]; each case changes one thing of the one before it.
  it.each<[string, Pin, Pin, Partial<Pin>]>([
    ['the row counts more marks: the row', pin(now, { mark: 1, verified: true }), pin(now, { mark: 2 }), { key: now, verified: false, mark: 2 }],
    ['it counts fewer: this device’s', pin(now, { mark: 2, verified: true }), pin(now, { mark: 1 }), { key: now, verified: true, mark: 2 }],
    ['as many, about the same key: this device’s', pin(now, { mark: 1, verified: true }), pin(now, { mark: 1 }), { key: now, verified: true }],
    ['as many, and the row has seen this device’s key replaced: the row', pin(old, { mark: 1 }), pin(now, { mark: 1, earlier: [old] }), { key: now }],
    ['fewer, though it has seen that: this device’s', pin(old, { mark: 2, verified: true }), pin(now, { mark: 1, earlier: [old] }), { key: old, verified: true }],
    ['as many, about another key it never saw replaced: this device’s', pin(now, { mark: 1 }), pin(next, { mark: 1 }), { key: now }],
    ['never marked on either: this device’s', pin(now), pin(old), { key: now }],
    ['never marked here, once there: the row', pin(now), pin(now, { mark: 1, verified: true }), { key: now, verified: true, mark: 1 }],
  ])('E2E-60: %s', (_, mine, row, kept) => { expect(merge(mine, row)).toMatchObject(kept); });

  it('E2E-60: no key either had seen is forgotten, and the one in use is not among the earlier', () => {
    const both = merge(pin(next, { mark: 2, earlier: [now], chat: 'c' }), pin(now, { mark: 1, earlier: [old] }));
    expect([both.key, [...both.earlier].sort(), both.chat]).toEqual([next, [now, old].sort(), 'c']);
    expect(merge(pin(now), pin(now, { chat: 'c' })).chat).toBe('c');
    expect(merge(pin(now, { chat: 'c' }), pin(now, { chat: 'd' })).chat).toBe('c');
    expect(merge(undefined, pin(now, { mark: 1 }))).toEqual(pin(now, { mark: 1 }));
    // The same row a second time changes nothing.
    expect(merge(both, pin(now, { mark: 1, earlier: [old] }))).toEqual(both);
  });
});

describe('a group’s member list', () => {
  const id = (n: number) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
  const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

  // no requirement: the bytes every client must agree on, at the ends of what each number holds (docs/encryption.md §4)
  it('is written big end first and up to 32 bits, with more people than one byte counts', () => {
    expect(LIST).toBe(0xf0a0);
    const list = { base: 0x01020304, people: new Map([[id(1), { key: null, first: 0xffffffff }]]) };
    expect(hex(encodeList(list))).toBe('01' + '01020304' + '0001' + '00000001000040008000000000000000' + '00' + 'ffffffff');
    expect(decodeList(encodeList(list))).toEqual(list);
    const many = { base: 0, people: new Map(Array.from({ length: 300 }, (_, n) => [id(n), { key: null, first: 1 }] as const)) };
    expect(hex(encodeList(many)).slice(0, 14)).toBe('01' + '00000000' + '012c');
    expect(decodeList(encodeList(many)).people.size).toBe(300);
  });

  // no requirement: as above; the order people are given in does not matter
  it('is the same whatever order its people come in', () => {
    const people = [1, 2, 0xffffffff].map((n) => [id(n), { key: null, first: n }] as const);
    expect(encodeList({ base: 1, people: new Map([...people].reverse()) })).toEqual(encodeList({ base: 1, people: new Map(people) }));
  });

  // no requirement: as above
  it('is not written with a number, an id or a key it could not be read back with', () => {
    const one = (who: string, key: string | null, first: number, base = 0) => () => encodeList({ base, people: new Map([[who, { key, first }]]) });
    const key = toBase64(all(32, 1));
    expect(one(id(1), key, 1)).not.toThrow();
    for (const bad of [one(id(1), key, -1), one(id(1), key, 1.5), one(id(1), key, NaN), one(id(1), key, 0x1_0000_0000), one(id(1), key, 1, -1), one('alice', key, 1),
      one(id(1).toUpperCase().replace('0001', 'ABCD'), key, 1), one(id(1), toBase64(all(31, 1)), 1), one(id(1), toBase64(all(33, 1)), 1), one(id(1), '', 1)]) expect(bad).toThrow();
  });
});
