import { options } from 'preact';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountAdd } from '../Scripts/pages/add.js';
import { mountJoin } from '../Scripts/pages/join.js';
import { mountMyStickers } from '../Scripts/pages/mystickers.js';
import { mountNewGroup } from '../Scripts/pages/newgroup.js';
import { mountReset } from '../Scripts/pages/reset.js';
import { mountSignIn } from '../Scripts/pages/signin.js';
import { mountSignUp } from '../Scripts/pages/signup.js';
import { mountStorage } from '../Scripts/pages/storage.js';
import { fakeApi, fill, flush, ok } from './helpers.js';

/**
 * The other tests draw at once (setup.ts). In a browser Preact draws a moment later and runs effects after the next
 * frame. These run with the browser's timing, to catch what only that timing breaks: a second tap in the same instant, an answer that
 * arrives after the page was replaced, what is drawn only after an `await`.
 */
const tick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 60); });

let drawAtOnce: typeof options.debounceRendering;
let effectsAtOnce: typeof options.requestAnimationFrame;
beforeAll(() => { drawAtOnce = options.debounceRendering; effectsAtOnce = options.requestAnimationFrame; options.debounceRendering = undefined; options.requestAnimationFrame = undefined; });
afterAll(() => { options.debounceRendering = drawAtOnce; options.requestAnimationFrame = effectsAtOnce; });

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

const submitTwice = (form: HTMLFormElement): void => {
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));   // the same instant: nothing has been drawn between them
};

describe('with the browser\'s timing', () => {
  it('UX-2: sign-in sends once when submitted twice in the same instant', async () => {
    const signIn = vi.fn(async () => ok({}));
    mountSignIn(root, fakeApi({ signIn }), vi.fn());
    fill(root, 'input[name="gomId"]', 'me');
    fill(root, 'input[type="password"]', 'matkhau-dai-123');
    await tick();
    submitTwice(root.querySelector('form')!);
    await tick();
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('UX-2: sign-up, join and reset send once as well', async () => {
    const signUp = vi.fn(async () => ok({}));
    mountSignUp(root, fakeApi({ signUpOpen: vi.fn(async () => ok({ open: true })), signUp }), vi.fn());
    await tick();
    fill(root, 'input[name="gomId"]', 'me'); fill(root, 'input[type="password"]', 'matkhau-dai-123'); fill(root, 'textarea', 'cousin');
    submitTwice(root.querySelector('form')!);
    await tick();
    expect(signUp).toHaveBeenCalledTimes(1);

    const join = vi.fn(async () => ok({ group: null }));
    mountJoin(root, fakeApi({ peekInvite: vi.fn(async () => ok({ invitedBy: 'An' })), join }), vi.fn(), 't');
    await tick();
    submitTwice(root.querySelector('form')!);
    await tick();
    expect(join).toHaveBeenCalledTimes(1);

    const reset = vi.fn(async () => ok(undefined));
    mountReset(root, fakeApi({ peekReset: vi.fn(async () => ok({ gomId: 'me' })), reset }), vi.fn(), 't');
    await tick();
    submitTwice(root.querySelector('form')!);
    await tick();
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('UX-2: the storage page deletes a group, previews and trims once when tapped twice in the same instant', async () => {
    const none = { count: 0, bytes: 0 };
    const found = { pictures: { count: 1, bytes: 1 }, videos: none, files: none, messages: 1, conversations: 1, before: '2026-01-02T00:00:00+00:00' };
    const never = () => new Promise<never>(() => {});
    const deleteEmptyGroup = vi.fn(never), trimFiles = vi.fn(never), trimMessages = vi.fn(never);
    const trimPreview = vi.fn(async () => ok(found)), trimMessagesPreview = vi.fn(async () => ok(found));
    mountStorage(root, fakeApi({
      me: vi.fn(async () => ok({ isOwner: true })),
      storage: vi.fn(async () => ok({ disk: null, database: 1, uploadsFolder: null, pictures: none, videos: none, files: none,
        direct: { conversations: 0, messages: 0, files: 0, bytes: 0 }, groups: [{ id: 'g', title: 't', members: 0, messages: 0, files: 0, bytes: 0 }], people: [] })),
      deleteEmptyGroup, trimFiles, trimMessages, trimPreview, trimMessagesPreview,
    }), vi.fn());
    await tick();
    const el = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
    const twice = async (s: string) => { el(s).click(); el(s).click(); await tick(); };
    el('[data-delete-group]').click(); await tick();
    await twice('[data-confirm-delete]');
    expect(deleteEmptyGroup).toHaveBeenCalledTimes(1);

    for (const [form, opener, preview, run] of [['trim', 'data-open-trim-files', trimPreview, trimFiles], ['mtrim', 'data-open-trim-messages', trimMessagesPreview, trimMessages]] as const) {
      el(`[${opener}]`).click(); await tick();
      const day = el<HTMLInputElement>(`#${form}-day`);
      day.value = '2026-01-01'; day.dispatchEvent(new Event('change', { bubbles: true })); await tick();
      await twice(`[data-${form}-preview]`);
      expect(preview).toHaveBeenCalledTimes(1);
      fill(root, `#${form}-confirm`, 'Delete'); await tick();
      await twice(`[data-${form}-confirm]`);
      expect(run).toHaveBeenCalledTimes(1);
      el('[data-storage-back]').click(); await tick();
    }
  });

  it('UX-2: my stickers makes one pack when Done is tapped twice in the same instant, and unsaves once', async () => {
    const never = () => new Promise<never>(() => {});
    const createStickerPack = vi.fn(never), unsaveStickerPack = vi.fn(never);
    mountMyStickers(root, fakeApi({
      stickerPacks: vi.fn(async () => ok([{ id: 'p', name: 'n', standard: false, mine: false, saved: true, hidden: false, maker: 'm', stickers: [] }])),
      createStickerPack, unsaveStickerPack,
    }), { pack: null, changed: vi.fn() });
    await tick();
    const unsave = root.querySelector<HTMLButtonElement>('[data-unsave]')!;
    unsave.click(); unsave.click();
    await tick();
    expect(unsaveStickerPack).toHaveBeenCalledTimes(1);
    root.querySelector<HTMLButtonElement>('[data-new-pack]')!.click();
    await tick();
    fill(root, '#pack-name', 'Mèo');
    await tick();
    const done = root.querySelector<HTMLButtonElement>('[data-pack-done]')!;
    done.click(); done.click();
    await tick();
    expect(createStickerPack).toHaveBeenCalledTimes(1);
  });

  it('UX-2: the friend request button sends once when tapped twice in the same instant', async () => {
    const askFriend = vi.fn(async () => ok({ status: 'requested' }));
    mountAdd(root, fakeApi({ me: vi.fn(async () => ok({})), askFriend }), vi.fn(), 'an');
    await tick();
    const send = root.querySelector<HTMLButtonElement>('[data-send]')!;
    send.click(); send.click();
    await tick();
    expect(askFriend).toHaveBeenCalledTimes(1);
  });

  it('UX-2: a new group is made once when the form is submitted twice in the same instant', async () => {
    const createGroup = vi.fn(async () => ok({ id: 'g1' }));
    const friends = vi.fn(async () => ok({ friends: [{ gomId: 'an', displayName: 'An' }] }));
    mountNewGroup(root, fakeApi({ me: vi.fn(async () => ok({})), friends, createGroup }), vi.fn(), 'an');
    await tick();
    fill(root, 'input[name="title"]', 'Family');
    await tick();
    submitTwice(root.querySelector('form')!);
    await tick();
    expect(createGroup).toHaveBeenCalledTimes(1);
  });

  // no requirement: how the page redraws
  it('an answer for a page that was replaced does not draw over the new one', async () => {
    let answer: (v: unknown) => void = () => undefined;
    const slow = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    mountSignUp(root, fakeApi({ signUpOpen: slow as never }), vi.fn());
    mountSignIn(root, fakeApi(), vi.fn());
    await tick();
    answer(ok({ open: true }));
    await tick();
    expect(root.querySelector('[data-sign-up]')).toBeNull();
    expect(root.querySelector('input[name="gomId"]')).not.toBeNull();
  });

  // no requirement: how the page redraws
  it('draws the answer to a first question once it arrives, without a test having to ask for a drawing', async () => {
    mountSignIn(root, fakeApi({ signUpOpen: vi.fn(async () => ok({ open: true })) }), vi.fn());
    expect(root.querySelector('[data-ask-to-join]')).toBeNull();
    await flush();
    await tick();
    expect(root.querySelector('[data-ask-to-join]')).not.toBeNull();
  });

  it('ACC-11: the code step takes the focus, and takes it again when a code is refused', async () => {
    const signIn = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 401, error: 'code_required' })
      .mockResolvedValueOnce({ ok: false, status: 401, error: 'invalid_code' });
    mountSignIn(root, fakeApi({ signIn }), vi.fn());
    fill(root, 'input[name="gomId"]', 'me'); fill(root, 'input[type="password"]', 'matkhau-dai-123');
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    expect(document.activeElement?.id).toBe('code');
    (document.activeElement as HTMLElement).blur();
    fill(root, '#code', '000000');
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    expect(document.activeElement?.id).toBe('code');
  });
});
