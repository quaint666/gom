import { describe, expect, it, vi } from 'vitest';
import type { Api, ChatMessage, Sealed, SearchSoFar } from '../Scripts/api.js';
import { wrap } from '../Scripts/e2e/page.js';
import { chat, msg } from './chat-harness.js';
import { owner, Server, session } from './e2e-harness.js';
import { ok } from './helpers.js';

const UNREADABLE = 'không mở được';
/** How many the fake server gives at a time, so a few messages make several pages. */
const PAGE = 2;

/** An encrypted chat of Alice's with these words in it, oldest first, and Alice's page over it. */
async function chatWith(words: string[]) {
  const server = new Server();
  const [alice, bob] = [owner(server, 'alice'), owner(server, 'bob')];
  const [a, b] = [session(server, alice), session(server, bob)];
  await b.start();
  const stored: ChatMessage[] = [];
  const api = {
    conversations: vi.fn(async () => ok([chat('c', 'Kia')])),
    search: vi.fn(),
    history: vi.fn(async (_c: string, before?: number) => {
      const older = stored.filter((m) => before === undefined || m.seq < before);
      return ok({ messages: structuredClone(older.slice(-PAGE).reverse()), hasMore: older.length > PAGE, lastSeq: stored.length });
    }),
    sendSealed: vi.fn(async (_c: string, clientId: string, sent: Omit<Sealed, 'device'>) => {
      const message: ChatMessage = { ...msg(stored.length + 1, 'mom', '', undefined, 'c'), clientId, sender: { id: 'alice', displayName: 'alice' }, sealed: { ...sent, device: a.id, replyTo: null } };
      stored.push(message);
      return ok(structuredClone(message));
    }),
  };
  const page = wrap(api as unknown as Api, a, UNREADABLE).api;
  for (const [i, text] of words.entries()) await page.send('c', `k${i}`, text);
  api.history.mockClear();
  return { page, api, stored };
}
const bodies = (found: { results: ChatMessage[] }) => found.results.map((m) => m.body);

describe('search in an encrypted chat', () => {
  it('E2E-61: finds words by opening messages on the device, newest first, and never asks the server', async () => {
    const { page, api } = await chatWith(['Phở ở Hà Nội', 'cơm tấm', 'ăn phở không', 'thôi', 'phở bò']);
    const found = await page.search('c', 'pho');
    expect(found.ok && bodies(found.data)).toEqual(['phở bò', 'ăn phở không', 'Phở ở Hà Nội']);
    expect(found.ok && found.data.reached).toBeNull();
    expect(api.search).not.toHaveBeenCalled();
    expect(JSON.stringify(api.history.mock.calls)).not.toContain('pho');
  });

  it('E2E-61: hands matches on as each page is read, with how far back it has looked', async () => {
    const { page, stored } = await chatWith(['một phở', 'hai', 'ba phở', 'bốn']);
    const seen: SearchSoFar[] = [];
    await page.search('c', 'phở', (sofar) => { seen.push(sofar); return true; });
    expect(seen.map(bodies)).toEqual([['ba phở'], ['ba phở', 'một phở']]);
    expect(seen.map((s) => s.reached)).toEqual([stored[2]!.createdAt, null]);
  });

  it('E2E-61: reads no further once told to stop', async () => {
    const { page, api } = await chatWith(['a', 'b', 'c', 'd', 'e', 'f']);
    await page.search('c', 'x', () => false);
    expect(api.history).toHaveBeenCalledOnce();
  });

  it('MSG-17: stops at 30 matches and says how far back that was', async () => {
    // No keys or signatures here: sealing and opening 34 real messages took this test near its time limit on a busy machine.
    const stored = Array.from({ length: 34 }, (_, i): ChatMessage => ({ ...msg(i + 1, 'mom', '', undefined, 'c'), createdAt: `2026-12-01T10:${String(i).padStart(2, '0')}:00Z`, sealed: { keyNumber: 1, device: 'd', ciphertext: `phở ${i}`, signature: '', replyTo: null } }));
    const api = {
      conversations: async () => ok([chat('c', 'Kia')]),
      history: async (_c: string, before?: number) => {
        const older = stored.filter((m) => before === undefined || m.seq < before);
        // Pages of four, so the thirtieth match falls inside one.
        return ok({ messages: older.slice(-4).reverse(), hasMore: older.length > 4, lastSeq: stored.length });
      },
    };
    const opens = { sealedHere: async () => false, open: async (_c: string, _meta: unknown, sealed: Sealed) => ({ text: sealed.ciphertext }) };
    const found = await wrap(api as unknown as Api, opens as never, UNREADABLE).api.search('c', 'phở');
    expect(found.ok && found.data.results).toHaveLength(30);
    expect(found.ok && found.data.reached).toBe(stored[4]!.createdAt);
  });

  it('E2E-61: a message that cannot be opened here is not found by what stands in its place', async () => {
    const { page, stored } = await chatWith(['bí mật']);
    stored[0]!.clientId = 'another';
    const found = await page.search('c', 'không mở');
    expect(found.ok && found.data.results).toEqual([]);
  });
});
