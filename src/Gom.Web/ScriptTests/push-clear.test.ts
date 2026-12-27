/** Which of a conversation's notifications the page closes. */
import { describe, expect, it, vi } from 'vitest';
import { createPusher } from '../Scripts/push.js';

function browser(data: ({ keep?: boolean } | null)[]) {
  const shown = data.map((d) => ({ data: d, close: vi.fn() }));
  const getNotifications = vi.fn(async (_: { tag: string }) => shown);
  const w = { navigator: { serviceWorker: { getRegistration: async () => ({ getNotifications }) } } };
  return { pusher: createPusher(w as never), shown, getNotifications, closed: () => shown.map((n) => n.close.mock.calls.length > 0) };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('closing a conversation’s notifications', () => {
  it('NOT-9: opening the conversation closes all of them', async () => {
    const t = browser([{ keep: true }, {}, null]);
    t.pusher.clear('c1', false);
    await settle();
    expect(t.getNotifications).toHaveBeenCalledWith({ tag: 'c1' });
    expect(t.closed()).toEqual([true, true, true]);
  });

  it('NOT-17: read elsewhere, all close but one telling of a taken-back message or a later mention', async () => {
    const t = browser([{ keep: true }, {}, null]);
    t.pusher.clear('c1', true);
    await settle();
    expect(t.closed()).toEqual([false, true, true]);
  });
});
