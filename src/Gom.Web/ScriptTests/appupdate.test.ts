import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppPusher, type AppPort } from '../Scripts/app.js';
import { HELLO_WAIT_MS, openUnlessTooOld, type UpdateScreenDeps } from '../Scripts/appupdate.js';
import { outboxStore, unsentCount } from '../Scripts/typed.js';
import { fail, fakeApi, ok, text } from './helpers.js';

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T & HTMLElement>(sel);
const click = async (sel: string) => { q(sel)!.click(); await flush(); };
// The clock is the test's, so a turn of it is what lets promises and drawing finish.
const flush = async () => { await vi.advanceTimersByTimeAsync(0); };
const PLAY = 'https://play.google.com/store/apps/details?id=com.example.gom';
const ME = { id: 'u1', gomId: 'lan', displayName: 'Lan', isOwner: false };

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); document.body.innerHTML = '<main id="app"></main>'; localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { vi.useRealTimers(); });

/** The page inside an app: `says` is the app's answer to the page's hello. */
function inApp(deps: Partial<UpdateScreenDeps> = {}, lowest = '4.0.0') {
  const port: AppPort = { postMessage: () => undefined, onmessage: null };
  const app = createAppPusher(port, window);
  const open = vi.fn();
  const all: UpdateScreenDeps = { api: fakeApi({ me: vi.fn(async () => ok(ME)) }), appPackage: 'com.example.gom', forgetKeys: vi.fn(async () => undefined), go: vi.fn(), ...deps };
  openUnlessTooOld(app, lowest, open, all);
  const says = async (release: string) => { port.onmessage!({ data: JSON.stringify({ t: 'hello', v: 1, app: release, push: true, permission: 'granted' }) }); await flush(); };
  return { open, says, deps: all };
}
const screen = () => q('[data-app-update]');

describe('a page inside an app older than the lowest release served', () => {
  it('PLT-39: shows the update screen in place of Gom', async () => {
    const { open, says } = inApp();
    await says('3.9.0');
    vi.advanceTimersByTime(HELLO_WAIT_MS * 2);

    expect(open).not.toHaveBeenCalled();
    expect(q('#app')).toBeNull();
    for (const words of ['Hãy cập nhật Gom', 'Bản Gom này đã cũ. Cập nhật từ Google Play để dùng tiếp. Tin chưa gửi và chữ đang soạn trong bản này sẽ mất.', 'Cập nhật', 'Đăng xuất']) expect(text(screen()!)).toContain(words);
    expect(q('a[data-app-update-get]')!.getAttribute('href')).toBe(PLAY);
  });

  it('PLT-39: takes the place of Gom also when the app answers late', async () => {
    const { open, says } = inApp();
    vi.advanceTimersByTime(HELLO_WAIT_MS);
    expect(open).toHaveBeenCalledTimes(1);
    await says('3.9.0');

    expect(screen()).not.toBeNull();
    expect(q('#app')).toBeNull();
  });

  it.each([['4.0.0'], ['4.0.1'], ['10.0.0'], ['not-a-release']])('PLT-39: an app that says %s gets Gom, once', async (release) => {
    const { open, says } = inApp();
    expect(open).not.toHaveBeenCalled();
    await says(release);
    vi.advanceTimersByTime(HELLO_WAIT_MS * 2);

    expect(open).toHaveBeenCalledTimes(1);
    expect(screen()).toBeNull();
  });

  it('PLT-39: a browser gets Gom at once', () => {
    const open = vi.fn();
    openUnlessTooOld(undefined, '4.0.0', open, { api: fakeApi(), appPackage: '', forgetKeys: vi.fn(), go: vi.fn() });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('PLT-39: where the server names no app, there is no link to Google Play', async () => {
    const { says } = inApp({ appPackage: '' });
    await says('3.9.0');
    expect(screen()).not.toBeNull();
    expect(q('a[data-app-update-get]')).toBeNull();
  });

  it('PLT-39: signs out, and forgets what the person had typed and their keys', async () => {
    outboxStore('lan').add({ clientId: 'c1', conversationId: 'x', body: 'chưa gửi' } as never);
    const { says, deps } = inApp();
    await says('3.9.0');

    await click('[data-app-update-signout]');
    expect(deps.api.signOut).not.toHaveBeenCalled();   // ACC-27: an unsent message is asked about first
    await click('[data-unsent-yes]');

    expect(deps.api.signOut).toHaveBeenCalledTimes(1);
    expect(unsentCount('lan')).toBe(0);
    expect(deps.forgetKeys).toHaveBeenCalledWith('u1');
    expect(deps.go).toHaveBeenCalledWith('/sign-in');
  });

  it('PLT-39: a sign-out the server does not answer is said, and nothing is forgotten', async () => {
    const { says, deps } = inApp({ api: fakeApi({ me: vi.fn(async () => ok(ME)), signOut: vi.fn(async () => fail('network', 0)) }) });
    await says('3.9.0');

    await click('[data-app-update-signout]');

    expect(q('[data-app-update] [role="alert"]')).not.toBeNull();
    expect(deps.go).not.toHaveBeenCalled();
    expect(deps.forgetKeys).not.toHaveBeenCalled();
  });
});
