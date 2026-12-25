import { describe, expect, it, vi } from 'vitest';

const wipe = vi.fn(async () => undefined);
vi.mock('../Scripts/keys/store.js', () => ({ createKeyStore: () => ({ load: async () => null, save: async () => undefined, wipe, wipeOthers: async () => undefined }) }));

/** The real start of the sign-in page (`main.ts`): where a device signed out from elsewhere lands. */
describe('the sign-in page as it starts', () => {
  it('ACC-31: asks whether this browser was signed out by its person, and wipes that person\'s keys', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => String(url) === '/api/me'
      ? new Response(JSON.stringify({ error: 'ended_by_you', user: 'u1' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
      : new Response(JSON.stringify({}), { status: 404 })));
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined }));
    history.replaceState(null, '', '/sign-in');
    document.body.innerHTML = '<div id="app"></div>';
    document.body.dataset['page'] = 'signin';
    document.body.dataset['limits'] = JSON.stringify({ ...JSON.parse(document.body.dataset['limits']!), encryption: true });

    await import('../Scripts/main.js');
    await vi.waitFor(() => expect(wipe).toHaveBeenCalledWith('u1'));
    vi.unstubAllGlobals();
  });
});
