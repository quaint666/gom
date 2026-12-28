import { describe, expect, it, vi } from 'vitest';
import type { Api } from '../Scripts/api.js';
import { pages, UNREADABLE } from './e2e-pages-harness.js';

/** A thread of the encrypted chat 'c': it has no keys of its own. */
async function threaded() {
  const p = pages();
  await p.start();
  const keys = vi.spyOn(p.server, 'read');
  await p.a.api.threads!('c');
  await p.b.api.threads!('c');
  return { ...p, keys };
}

describe('a thread of an encrypted chat', () => {
  it('THR-15: its words are sealed under the chat’s keys, and the other side reads them', async () => {
    const p = await threaded();
    const sent = await p.a.api.send('t', 'k1', 'bí mật');
    expect(sent.ok && sent.data.body).toBe('bí mật');
    expect(p.a.plain.send).not.toHaveBeenCalled();
    expect(JSON.stringify(p.stored)).not.toContain('bí mật');
    const read = await p.b.api.history('t');
    expect(read.ok && read.data.messages.map((m) => m.body)).toEqual(['bí mật']);
    // Keys are the chat's: none were ever asked for under the thread's own name.
    expect([...new Set(p.keys.mock.calls.map((c) => c[0]))]).toEqual(['c']);
  });

  it('THR-15: a message of a thread does not open as one of the main chat', async () => {
    const p = await threaded();
    await p.a.api.send('t', 'k1', 'trong chủ đề');
    p.stored[0]!.conversationId = 'c';
    const read = await p.b.api.history('c');
    expect(read.ok && read.data.messages.map((m) => m.body)).toEqual([UNREADABLE]);
  });

  it('THR-15: a reaction in it is sealed, and opens on the other side', async () => {
    const p = await threaded();
    const sent = await p.a.api.send('t', 'k1', 'một');
    if (!sent.ok) throw new Error(sent.error);
    await p.b.api.history('t');
    await p.b.api.react('t', sent.data.id, '👍');
    expect(p.b.plain.react.mock.calls[0]![2]).toHaveProperty('sealed');
    const read = await p.a.api.history('t');
    expect(read.ok && read.data.messages[0]!.reactions?.map((r) => r.emoji)).toEqual(['👍']);
  });

  it('THR-15: nothing goes to a thread the page has not been told of', async () => {
    const p = pages();
    await p.start();
    await p.a.api.send('t', 'k1', 'bí mật');
    await p.a.api.sendSticker('t', 'k2', '1f600');
    expect([p.a.plain.send.mock.calls, (p.a.plain as unknown as Api & { sendSealed: { mock: { calls: unknown[] } } }).sendSealed.mock.calls]).toEqual([[], []]);
  });
});
