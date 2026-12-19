import { describe, expect, it, vi } from 'vitest';

/** The real start of the page (`main.ts`), so what it hands from one part to another is run, not replaced by a fake. */
describe('the page as it starts', () => {
  it('NOT-17: closes what was read elsewhere but not a notice marked to stay', async () => {
    const C = '11111111-1111-4111-8111-111111111111';
    const kept = { data: { keep: true }, close: vi.fn() };
    const plain = { data: {}, close: vi.fn() };
    const registration = { getNotifications: vi.fn(async () => [kept, plain]), pushManager: { getSubscription: async () => null }, update: async () => undefined };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register: async () => registration, ready: Promise.resolve(registration), getRegistration: async () => registration, addEventListener: () => undefined, controller: null },
    });
    const answers: Record<string, unknown> = {
      '/api/me': { id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false, readReceipts: true },
      '/api/conversations': [{ id: C, kind: 'direct', title: 'Minh', peer: { id: 'u-minh', gomId: 'minh', displayName: 'Minh' }, lastSeq: 1, lastReadSeq: 1, unread: 0, lastMessage: null }],
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const found = answers[String(url)];
      return new Response(JSON.stringify(found ?? {}), { status: found === undefined ? 404 : 200, headers: { 'Content-Type': 'application/json' } });
    }));
    vi.stubGlobal('WebSocket', class { send(): void {} close(): void {} addEventListener(): void {} });
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined }));
    vi.stubGlobal('requestIdleCallback', () => 0);
    document.body.innerHTML = '<div id="app"></div>';
    document.body.dataset['page'] = 'home';

    await import('../Scripts/main.js');

    await vi.waitFor(() => expect(plain.close).toHaveBeenCalled());
    expect(kept.close).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
