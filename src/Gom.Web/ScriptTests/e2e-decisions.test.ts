/** The decisions the Android app makes too (tests/vectors/decisions.json). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Api } from '../Scripts/api.js';
import { givable, sealKey } from '../Scripts/e2e/handover.js';
import { wrap } from '../Scripts/e2e/page.js';
import type { Session } from '../Scripts/e2e/session.js';
import { fromBase64, toBase64 } from '../Scripts/keys/crypto.js';
import { CHAT, owner, Server, session } from './e2e-harness.js';
import { browserOf, type Said } from './e2e-replace-harness.js';
import { ok } from './keys-fake.js';

const vectors = JSON.parse(readFileSync('../../tests/vectors/decisions.json', 'utf8')) as {
  readable: { says: string; chat: 'direct' | 'group' | 'announcements' | 'unlisted'; thread?: boolean; seenSealed?: boolean; goes: boolean }[];
  handedKeys: { says: string; handed: ('right' | 'wrong' | 'junk')[]; kept: boolean }[];
};

describe('whether readable words may go into a chat', () => {
  it.each(vectors.readable)('E2E-38: $says', async ({ chat, thread, seenSealed, goes }) => {
    const sent: string[] = [];
    const listed = chat === 'unlisted' ? [] : [{ id: 'c', kind: chat === 'announcements' ? 'announce' : chat, lastMessage: null, ...(thread ? { threads: ['t'] } : {}) }];
    const api = {
      conversations: async () => ok(listed),
      send: async (to: string) => { sent.push(to); return ok({ id: '1', sender: { id: 'me' }, conversationId: to, clientId: 'x' }); },
    } as unknown as Api;
    const session = seenSealed ? { sealedHere: async () => true, seal: async () => ({ ok: false, why: 'blocked' }), adopt: () => undefined } as unknown as Session : null;
    const page = wrap(api, session, '?').api;
    await page.conversations();

    await page.send(thread ? 't' : 'c', 'x', 'chào');

    expect(sent.length > 0).toBe(goes);
  });
});

/** Alice wrote before Bob had keys; her device has handed them over, and `handed` is what reaches him for that message. */
async function late(handed: ('right' | 'wrong' | 'junk')[]) {
  const server = new Server();
  const alice = owner(server, 'alice');
  server.people.set('bob', { id: 'bob', accountKey: null, retiredKeys: [], devices: [] });
  const a = session(server, alice);
  const out = await a.seal(CHAT, 'm1', { text: 'trước' });
  if (!out.ok) throw new Error('not sealed');
  const early: Said = { meta: { sender: 'alice', clientId: 'm1' }, sealed: { ...out.sealed, device: a.id } };
  const bob = owner(server, 'bob');
  const b = session(server, bob);
  await b.start();
  await a.sync(CHAT);
  const real = server.handed.find((h) => h.number === early.sealed.keyNumber)!;
  const to = givable(server.people.get('bob')!, { key: bob.accountKey, verified: false, earlier: [] }, fromBase64)!;
  const other = await sealKey(to, { chat: CHAT, to: 'bob', number: real.number }, new Uint8Array(32), a.identity.deviceSecret);
  const rows = { right: real, wrong: { ...real, sealed: toBase64(other.sealed), signature: toBase64(other.signature) }, junk: { ...real, sealed: toBase64(new Uint8Array(80).fill(7)), signature: toBase64(new Uint8Array(64).fill(7)) } };
  server.handed = handed.map((kind) => rows[kind]);
  return { server, bob, b, early };
}

describe('of the keys handed for a number', () => {
  it.each(vectors.handedKeys)('E2E-86: opening a message, $says', async ({ handed, kept }) => {
    const { b, early } = await late(handed);

    expect(await b.open(CHAT, early.meta, early.sealed)).toEqual(kept ? { text: 'trước' } : null);
  });

  it.each(vectors.handedKeys)('E2E-86: replacing the keys, $says', async ({ handed, kept }) => {
    const { server, bob, b, early } = await late(handed);
    const page = await browserOf(server, bob, b, [early]);

    expect((await page.replace()).ok).toBe(true);

    expect(await (await page.another()).open(CHAT, early.meta, early.sealed)).toEqual(kept ? { text: 'trước' } : null);
  });
});
