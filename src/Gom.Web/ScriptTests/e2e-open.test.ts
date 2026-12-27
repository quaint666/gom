/** Whether a page uses the keys this browser holds: only whole ones that are still the person's, and only when it is asked to. */
import { describe, expect, it, vi } from 'vitest';
import type { Api } from '../Scripts/api.js';
import { open } from '../Scripts/e2e/page.js';
import type { Kept } from '../Scripts/keys/store.js';
import { newIdentity } from '../Scripts/keys/crypto.js';
import { say } from '../Scripts/say.js';
import { chat } from './chat-harness.js';
import { box, Server, sessionApi, owner } from './e2e-harness.js';
import { ok } from './helpers.js';

const identity = newIdentity();
const whole: Kept = { userId: 'alice', identity };

async function opened(kept: Kept | null, { locked = false, signedIn = true } = {}) {
  const server = new Server();
  const alice = owner(server, 'alice');
  server.person('bob');
  const send = vi.fn(), sendSealed = vi.fn(async () => ({ ok: false, status: 0, error: 'network' }));
  const api = {
    ...sessionApi(server, alice.backup, { person: 'alice', device: identity.deviceId }), send, sendSealed,
    me: async () => (signedIn ? ok({ id: 'alice', displayName: 'Alice' }) : { ok: false, status: 0, error: 'network' }),
    conversations: async () => ok([chat('c', 'Bob')]),
  };
  const page = await open(api as unknown as Api, { load: async () => kept, chats: () => box() } as never,
    { unreadable: '', changed: () => undefined, locked, words: { safety: say.safety, keyChanged: say.chat.keyChanged, cancel: say.common.cancel } as never });
  const sent = await page.api.send('c', 'k1', 'bí mật');
  // Whatever it does, the words themselves never go.
  expect(send).not.toHaveBeenCalled();
  return { uses: page.safety !== undefined && page.groups !== undefined, sent };
}

describe('a page with the keys of this browser', () => {
  it('E2E-38: uses whole ones', async () => {
    expect((await opened(whole)).uses).toBe(true);
  });

  it.each<[string, Kept | null, object?]>([
    ['E2E-13: there are none', null],
    ['E2E-25: the server no longer holds them', { ...whole, aside: true }],
    ['E2E-24: they were never confirmed', { ...whole, pending: {} as never }],
    ['E2E-23: the person has put the question off', whole, { locked: true }],
    ['E2E-26: nobody says whose they would be', whole, { signedIn: false }],
  ])('%s: nothing is opened or sent with them', async (_, kept, over) => {
    const { uses, sent } = await opened(kept, over);
    expect(uses).toBe(false);
    expect(sent).toMatchObject({ ok: false, error: 'chat_encrypted' });
  });
});
