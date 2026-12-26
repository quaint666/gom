import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, HeldAttachment } from '../Scripts/api.js';
import type { SealedFiles } from '../Scripts/e2e/files.js';
import { C1, chat, msg, recalled, startChat } from './chat-harness.js';
import { flush, ok } from './helpers.js';
import { png } from './picture-fixtures.js';

const part = { k: 'k', sha: 's', n: 9 };
/** A picture of an encrypted chat as the opened message describes it. */
const sealed = (id: string, extra: Partial<HeldAttachment> = {}): HeldAttachment => ({
  id, kind: 'image', name: `${id}.webp`, size: 9, width: 40, height: 30, sealed: { id, kind: 'image', name: `${id}.webp`, ...part }, ...extra,
});
const picture = (attachments: HeldAttachment[], body = ''): ChatMessage => ({ ...msg(1, 'mom', body), attachments });

/** The opened pictures: `ready` says what each is shown from. */
function opened(ready: (id: string, small: boolean) => string | null | false = (id, small) => `blob:${id}${small ? '-small' : ''}`) {
  let changed = () => {};
  const files = { url: vi.fn((a: HeldAttachment, small: boolean) => ready(a.id, small)), opened: () => undefined, open: async () => false as const, keep: vi.fn<SealedFiles['keep']>(), listen: (run: () => void) => { changed = run; } };
  return { files, came: async () => { changed(); await flush(); } };
}

async function page(message: ChatMessage, files: SealedFiles, api: Record<string, unknown> = {}) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const harness = startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 1 })], history: { [C1]: [message] }, encrypted: true, files, api });
  await flush();
  const press = async (selector: string) => { root.querySelector<HTMLElement>(selector)!.click(); await flush(); await flush(); };
  return { root, press, ...harness };
}
/** Every address anything on the page is shown or saved from. */
const addresses = (root: Element) => [...root.querySelectorAll('img, a')].map((e) => e.getAttribute('src') ?? e.getAttribute('href') ?? '');

beforeEach(() => localStorage.clear());

describe('a picture in an encrypted chat', () => {
  it('E2E-77: says it is being opened, then shows what this device opened, never the server’s copy', async () => {
    let url: string | null = null;
    const { files, came } = opened(() => url);
    const { root } = await page(picture([sealed('a')]), files);
    expect(root.querySelector('[data-pic="a"]')!.textContent).toContain('Đang tải và mở…');
    url = 'blob:a';
    await came();
    expect(root.querySelector('[data-pic="a"] img')!.getAttribute('src')).toBe('blob:a');
    expect(root.querySelector('[data-pic="a"]')!.textContent).toBe('');
    expect(addresses(root).filter((x) => x.includes('/api/attachments'))).toEqual([]);
  });

  it('E2E-74: one that cannot be opened shows nothing of it, only that, with the words', async () => {
    const { files } = opened(() => false);
    const { root } = await page(picture([sealed('a')], 'ảnh đây'), files);
    expect(root.querySelector('[data-cannot-open="a"]')!.textContent).toBe('Không mở được tệp này.');
    expect(root.querySelector('[data-pic="a"]')).toBeNull();
    expect(root.textContent).toContain('ảnh đây');
  });

  it('E2E-98: a file its message does not describe cannot be opened, and is not asked of the server', async () => {
    const { files } = opened();
    const videos: HeldAttachment[] = [
      { id: 'a', kind: 'image', name: '', size: 32, width: null, height: null, sealed: null },
      { id: 'b', kind: 'video', name: '', size: 32, width: null, height: null, sealed: null },
      { id: 'c', kind: 'file', name: '', size: 32, width: null, height: null, sealed: null },
    ];
    const { root } = await page(picture(videos), { ...files, url: () => false, opened: () => false as const });
    expect(root.querySelectorAll('[data-cannot-open]')).toHaveLength(3);
    expect(addresses(root).filter((x) => x.includes('/api/attachments'))).toEqual([]);
  });

  it('E2E-77: is shown large, and saved, from what this device opened, with no forwarding', async () => {
    const { files } = opened();
    const { root, press } = await page(picture([sealed('a')]), files, { media: async () => ok({ items: [], hasMore: false }) });
    await press('[data-pic="a"]');
    expect(root.querySelector('[data-viewer] img.vimg')!.getAttribute('src')).toBe('blob:a');
    expect(root.querySelector('[data-viewer-download]')!.getAttribute('href')).toBe('blob:a');
    expect(root.querySelector('[data-viewer-download]')!.getAttribute('download')).toBe('a.webp');
    expect(root.querySelector('[data-viewer-forward]')).toBeNull();
    await press('[data-viewer-close]');
    await press('[data-msg="id1"] button[data-menu]');
    expect(root.querySelector('[data-save]')!.getAttribute('href')).toBe('blob:a');
    expect(root.querySelector('button[data-forward]')).toBeNull();
  });

  it('E2E-77: only the large pictures at hand are opened in the viewer', async () => {
    const { files } = opened();
    const { press } = await page(picture(['a', 'b', 'c', 'd'].map((id) => sealed(id))), files, { media: async () => ok({ items: [], hasMore: false }) });
    await press('[data-pic="a"]');
    expect(new Set(files.url.mock.calls.filter(([, small]) => !small).map(([a]) => a.id))).toEqual(new Set(['a', 'b']));
  });

  it('E2E-73: a picture chosen for it goes to the tray as this device sealed it, saying so while it does', async () => {
    const { files } = opened();
    let done: (a: HeldAttachment) => void = () => {};
    const upload = vi.fn(() => new Promise((resolve) => { done = (a) => resolve(ok(a)); }));
    const { root } = await page(picture([]), files, { upload });
    const chooser = root.querySelector<HTMLInputElement>('input[name="gallery"]')!;
    Object.defineProperty(chooser, 'files', { configurable: true, value: [new File([png(2, 2)], 'b.png', { type: 'image/png' })] });
    chooser.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(root.querySelector('[data-tray]')!.textContent).toContain('Đang mã hóa…');
    done(sealed('b'));
    await flush();
    await flush();
    expect(root.querySelector('[data-tray] img')!.getAttribute('src')).toBe('blob:b-small');
  });

  it('E2E-80: is let go once its message is taken back', async () => {
    const { files } = opened();
    const message = picture([sealed('a')]);
    const { handlers } = await page(message, files);
    expect([...files.keep.mock.lastCall![0]]).toEqual(['a']);
    handlers().event(C1, recalled(message, 2));
    await flush();
    expect([...files.keep.mock.lastCall![0]]).toEqual([]);
  });
});
