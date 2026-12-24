import { describe, expect, it, vi } from 'vitest';

/** The real start of the page inside the desktop app (`main.ts`): the screens and the chat page wired as they are. */
describe('the page as it starts in the desktop app', () => {
  it('NOT-9: a clicked notification brings the chat to the front from Settings', async () => {
    const C = '11111111-1111-4111-8111-111111111111';
    let app: (message: string) => void = () => undefined;
    Object.assign(window, { gomDesktop: { postMessage: () => undefined, listen: (cb: (message: string) => void) => { app = cb; } } });
    const answers: Record<string, unknown> = {
      '/api/me': { id: 'u1', gomId: 'mom', displayName: 'Mẹ', isOwner: false, readReceipts: true },
      '/api/conversations': [{ id: C, kind: 'direct', title: 'Minh', peer: { id: 'u-minh', gomId: 'minh', displayName: 'Minh' }, lastSeq: 0, lastReadSeq: 0, unread: 0, lastMessage: null }],
    };
    const fetched = vi.fn(async (url: string) => {
      const found = answers[String(url)];
      return new Response(JSON.stringify(found ?? {}), { status: found === undefined ? 404 : 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetched);
    vi.stubGlobal('WebSocket', class { send(): void {} close(): void {} addEventListener(): void {} });
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined }));
    vi.stubGlobal('requestIdleCallback', () => 0);
    history.replaceState(null, '', '/settings');
    document.body.innerHTML = '<div id="app"></div>';
    document.body.dataset['page'] = 'settings';

    await import('../Scripts/main.js');
    const shown = (view: string): boolean => !document.querySelector<HTMLElement>(`[data-view="${view}"]`)!.hidden;
    await vi.waitFor(() => expect(fetched.mock.calls.map((c) => String(c[0]))).toContain('/api/conversations'));
    await new Promise((r) => setTimeout(r, 20));
    expect(shown('settings')).toBe(true);

    app(JSON.stringify({ t: 'open', c: C }));
    await vi.waitFor(() => expect(shown('chats')).toBe(true));
    expect(location.pathname).toBe(`/c/${C}`);
    vi.unstubAllGlobals();
  });
});
