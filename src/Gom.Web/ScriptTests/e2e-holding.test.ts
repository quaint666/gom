/** What this device holds and gives: opened files at their limits, and earlier keys handed to another person. */
import { describe, expect, it, vi } from 'vitest';
import type { HeldAttachment, Result } from '../Scripts/api.js';
import { sealBlob } from '../Scripts/e2e/blob.js';
import type { Person } from '../Scripts/e2e/trust.js';
import { createFiles } from '../Scripts/e2e/files.js';
import { createHanding } from '../Scripts/e2e/handing.js';
import { encryptionKey } from '../Scripts/e2e/handover.js';
import type { MemberList } from '../Scripts/e2e/list.js';
import { newIdentity, toBase64, type Bytes } from '../Scripts/keys/crypto.js';
import { box } from './e2e-harness.js';
import { ok } from './helpers.js';
import { gif, jpeg, webp } from './picture-fixtures.js';

// A hundred keys are really sealed: slow on a busy machine, which is no fault of theirs.
vi.setConfig({ testTimeout: 60_000 });

let made = 0;
URL.createObjectURL = () => `blob:${++made}`;
URL.revokeObjectURL = () => undefined;

async function held(plain: Bytes, id = 'a', kind: HeldAttachment['kind'] = 'image', small = false) {
  const { sealed, key, sha } = await sealBlob(plain);
  const part = { k: toBase64(key), sha: toBase64(sha), n: plain.length };
  const file: HeldAttachment = { id, kind, name: 'a', size: plain.length, width: null, height: null, sealed: { id, kind, name: 'a', ...part, ...(small ? { t: part } : {}) } };
  return { sealed, file };
}
const away = (error: 'network' | 'server'): Result<Bytes> => ({ ok: false, status: 0, error });

describe('a picture received in an encrypted chat', () => {
  it.each<[string, Bytes, boolean]>([
    ['60,000,000 pixels', jpeg(10_000, 6_000), true], ['one row more', jpeg(10_000, 6_001), false],
    ['1,000 frames', gif(1, 1, 1_000), true], ['1,001 frames', gif(1, 1, 1_001), false],
    ['150,000,000 pixels in all its frames', gif(1_000, 1_000, 150), true], ['one frame more', gif(1_000, 1_000, 151), false],
    ['no picture', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>') as Bytes, false],
  ])('E2E-10: of %s is shown: %#', async (_, plain, shows) => {
    const { sealed, file } = await held(plain);
    const files = createFiles({ fetch: async () => ok(sealed) });
    files.url(file, false);
    await vi.waitFor(() => expect(files.url(file, false)).not.toBeNull());
    expect(typeof files.url(file, false)).toBe(shows ? 'string' : 'boolean');
  });

  // no requirement: how hard a device tries, so that neither a lost network nor a gone file has it ask without end
  it('is asked for again after 5, 10, 20, 40 and then every 60 seconds while there is no answer, and not at all once it is gone', async () => {
    const { sealed, file } = await held(webp(3, 3));
    const waits: number[] = [];
    let again: () => void = () => undefined;
    let answer: Result<Bytes> = away('network');
    const fetch = vi.fn(async () => answer);
    const files = createFiles({ fetch, wait: (run, ms) => { waits.push(ms); again = run; } });
    files.url(file, false);
    for (let i = 1; i <= 7; i++) { await vi.waitFor(() => expect(waits).toHaveLength(i)); if (i === 4) answer = away('server'); if (i < 7) again(); }
    expect(waits).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
    answer = ok(sealed);
    again();
    await vi.waitFor(() => expect(files.url(file, false)).toEqual(expect.any(String)));

    const gone = createFiles({ fetch: async () => ({ ok: false, status: 404, error: 'unknown' }), wait: (_run, ms) => { waits.push(ms); } });
    gone.url(file, false);
    await vi.waitFor(() => expect(gone.url(file, false)).toBe(false));
    expect(waits).toHaveLength(7);
  });

  // no requirement: as above
  it('is fetched with at most three others, and one the person opens goes ahead of those only drawn', async () => {
    const all = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => held(webp(3, 3), id)));
    const film = await held(new TextEncoder().encode('a file they want') as Bytes, 'wanted', 'file');
    const asked: string[] = [];
    const answers: (() => void)[] = [];
    const sealed = new Map([...all, film].map((h) => [h.file.id, h.sealed]));
    const files = createFiles({ fetch: (id) => new Promise((resolve) => { asked.push(id); answers.push(() => resolve(ok(sealed.get(id)!))); }) });
    for (const { file } of all) files.url(file, false);
    expect(asked).toEqual(['a', 'b', 'c', 'd']);
    void files.open(film.file);
    answers[0]!();
    await vi.waitFor(() => expect(asked).toHaveLength(5));
    expect(asked[4]).toBe('wanted');
  });

  it('E2E-73: a video is drawn by its small picture alone, a file by nothing, and neither is fetched for it', async () => {
    const fetch = vi.fn(async () => away('network'));
    const files = createFiles({ fetch, wait: () => undefined });
    const [bare, video, plain] = [await held(webp(3, 3), 'v1', 'video'), await held(webp(3, 3), 'v2', 'video', true), await held(webp(3, 3), 'f', 'file', true)];
    expect([files.url(bare.file, true), files.url(bare.file, false), files.url(video.file, false), files.url(plain.file, true)]).toEqual([false, false, false, false]);
    expect(fetch).not.toHaveBeenCalled();
    expect(files.url(video.file, true)).toBeNull();
    expect(fetch.mock.calls).toEqual([['v2', true]]);
  });

  it('E2E-98: one its message does not describe opens to nothing', async () => {
    const files = createFiles({ fetch: async () => away('network') });
    const shut = { ...(await held(webp(3, 3))).file, sealed: null };
    expect([files.url(shut, false), files.opened(shut), await files.open(shut)]).toEqual([false, false, false]);
  });
});

describe('earlier keys given to another person', () => {
  const [me, friend] = [newIdentity(), newIdentity()];
  const friendKey = toBase64(friend.accountPublic);

  async function giving(lacks: Person['lacks'], { has = 300, from = 0 } = {}) {
    const kept = box();
    for (let n = 1; n <= has; n++) if (n > from) await kept.put(`key:c:${n}`, { key: new Uint8Array(32), saved: true });
    const { publicKey, certificate } = await encryptionKey(friend.accountSecret, 'friend');
    const person: Person = { id: 'friend', accountKey: friendKey, retiredKeys: [], devices: [], encryptionKey: publicKey, encryptionCertificate: certificate, ...(lacks === undefined ? {} : { lacks }) };
    const sent: { to: string; numbers: number[] }[] = [];
    const fromBackup = vi.fn(async () => undefined);
    const handing = createHanding({
      api: { handKeys: async (_c, { to, keys }) => { sent.push({ to, numbers: keys.map((k) => k.number) }); return ok(undefined); }, handovers: async () => ok({ keys: [] }) },
      identity: me, userId: 'me', box: kept, store: { keep: async () => undefined, pin: async () => ({ key: friendKey, verified: false, earlier: [] }) }, fromBackup, signer: async () => null,
    });
    return { give: (list?: MemberList) => handing.give('c', [person], list), sent, fromBackup };
  }
  const list = (first: number, key: string | null = friendKey): MemberList => ({ base: 0, people: new Map([['friend', { key, first }]]) });
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

  it('E2E-56: what they lack and no more, at most a hundred at a time', async () => {
    const some = await giving([1, 3, [7, 9]]);
    await some.give();
    expect(some.sent).toEqual([{ to: 'friend', numbers: [1, 3, 7, 8, 9] }]);
    expect(some.fromBackup).not.toHaveBeenCalled();
    for (const [lacks, numbers] of [[[[1, 100]], range(1, 100)], [[[1, 101]], range(1, 100)]] as [Person['lacks'], number[]][]) {
      const { give, sent } = await giving(lacks);
      await give();
      expect(sent).toEqual([{ to: 'friend', numbers }]);
    }
    for (const none of [undefined, []]) {
      const { give, sent } = await giving(none);
      await give();
      expect(sent).toEqual([]);
    }
  });

  it('E2E-86: in a group, never one from before the first number the list gives them, whatever the server says they lack', async () => {
    const given = async (first: number, lacks: Person['lacks']) => { const { give, sent } = await giving(lacks); await give(list(first)); return sent.flatMap((s) => s.numbers); };
    expect(await given(5, [[1, 7]])).toEqual([5, 6, 7]);
    expect(await given(5, [[5, 5]])).toEqual([5]);
    expect(await given(5, [[1, 4]])).toEqual([]);
    expect(await given(5, [3, 4, 5, [6, 7]])).toEqual([5, 6, 7]);
  });

  it('E2E-82, E2E-86: in a group, none to one the list does not hold, or holds under another key or none', async () => {
    for (const held of [{ base: 0, people: new Map() } as MemberList, list(1, toBase64(me.accountPublic)), list(1, null)]) {
      const { give, sent } = await giving([[1, 3]]);
      await give(held);
      expect(sent).toEqual([]);
    }
  });

  it('E2E-56: one this device does not hold is looked for in the backup, and left out when it is not there', async () => {
    const { give, sent, fromBackup } = await giving([[1, 4]], { from: 2 });
    await give();
    expect(fromBackup).toHaveBeenCalledOnce();
    expect(sent).toEqual([{ to: 'friend', numbers: [3, 4] }]);
    const nothing = await giving([[1, 2]], { from: 2 });
    await nothing.give();
    expect(nothing.sent).toEqual([]);
  });
});
