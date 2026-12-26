import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, HeldAttachment } from '../Scripts/api.js';
import type { Opened, SealedFiles } from '../Scripts/e2e/files.js';
import { C1, chat, msg, startChat } from './chat-harness.js';
import { flush, ok } from './helpers.js';

const part = { k: 'k', sha: 's', n: 9 };
const sealed = (id: string, kind: HeldAttachment['kind'], name: string, extra: Partial<HeldAttachment> = {}): HeldAttachment => ({
  id, kind, name, size: 9, width: null, height: null, sealed: { id, kind, name, ...part, ...(kind === 'video' ? { t: part } : {}) }, ...extra,
});
const message = (attachments: HeldAttachment[]): ChatMessage => ({ ...msg(1, 'mom', ''), attachments });

/** The device's opened files: nothing is opened until asked for, and what is asked for comes when `came` says so. */
function device() {
  let changed = () => {};
  const state = new Map<string, Opened | null | false>();
  const waiting = new Map<string, ((o: Opened | false) => void)[]>();
  const files = {
    url: vi.fn((a: HeldAttachment, small: boolean) => (a.kind === 'video' && small ? `blob:${a.id}-still` : false)),
    opened: (a: HeldAttachment) => state.get(a.id),
    open: vi.fn((a: HeldAttachment) => new Promise<Opened | false>((resolve) => {
      const held = state.get(a.id);
      if (held !== undefined && held !== null) { resolve(held); return; }
      state.set(a.id, null);
      waiting.set(a.id, [...(waiting.get(a.id) ?? []), resolve]);
      changed();
    })),
    keep: vi.fn(),
    listen: (run: () => void) => { changed = run; },
  } satisfies SealedFiles;
  const came = async (id: string, type: string | false) => {
    const answer: Opened | false = type === false ? false : { url: `blob:${id}`, type };
    state.set(id, answer);
    for (const done of waiting.get(id) ?? []) done(answer);
    changed();
    await flush();
  };
  return { files, came };
}

const saved: { href: string; name: string }[] = [];
beforeEach(() => {
  localStorage.clear();
  saved.length = 0;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push({ href: this.getAttribute('href')!, name: this.download }); });
});
afterEach(() => vi.restoreAllMocks());

async function page(attachments: HeldAttachment[], files: SealedFiles, api: Record<string, unknown> = {}) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const harness = startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 1 })], history: { [C1]: [message(attachments)] }, encrypted: true, files, api });
  await flush();
  const press = async (selector: string) => { root.querySelector<HTMLElement>(selector)!.click(); await flush(); await flush(); };
  return { root, press, ...harness };
}
const addresses = (root: Element) => [...root.querySelectorAll('img, a, video, audio')].map((e) => e.getAttribute('src') ?? e.getAttribute('href') ?? '');

describe('a file, a video or a sound in an encrypted chat', () => {
  it('E2E-77: nothing of it is fetched until asked for, then it is saved under its name from what this device opened', async () => {
    const { files, came } = device();
    const { root, press } = await page([sealed('a', 'file', 'sổ.pdf')], files);
    expect(files.open).not.toHaveBeenCalled();
    await press('[data-file="a"]');
    expect(root.querySelector('[data-file="a"]')!.textContent).toContain('Đang tải và mở…');
    await came('a', 'application/octet-stream');
    expect(saved).toEqual([{ href: 'blob:a', name: 'sổ.pdf' }]);
    expect(addresses(root).filter((x) => x.includes('/api/attachments'))).toEqual([]);
  });

  it('E2E-74: one that does not open shows only that, and saves nothing', async () => {
    const { files, came } = device();
    const { root, press } = await page([sealed('a', 'file', 'sổ.pdf')], files);
    await press('[data-file="a"]');
    await came('a', false);
    expect(root.querySelector('[data-cannot-open="a"]')!.textContent).toBe('Không mở được tệp này.');
    expect(saved).toEqual([]);
  });

  it('E2E-75: asks before saving an app file, and saves nothing on a no', async () => {
    const { files, came } = device();
    const { root, press } = await page([sealed('a', 'file', 'thiệp.apk')], files);
    expect(root.querySelector('[data-app-file-warning]')).not.toBeNull();
    await press('[data-file="a"]');
    expect(files.open).not.toHaveBeenCalled();
    await press('[data-question-no]');
    expect(files.open).not.toHaveBeenCalled();
    await press('[data-file="a"]');
    await press('[data-question-yes]');
    await came('a', 'application/octet-stream');
    expect(saved).toEqual([{ href: 'blob:a', name: 'thiệp.apk' }]);
  });

  it('E2E-75: the message menu asks before saving an app file too', async () => {
    const { files } = device();
    const { root, press } = await page([sealed('a', 'file', 'thiệp.apk')], files);
    await press('[data-msg="id1"] button[data-menu]');
    await press('button[data-save]');
    expect(root.querySelector('[data-question]')).not.toBeNull();
    expect(files.open).not.toHaveBeenCalled();
  });

  it('E2E-77: a video shows its still picture, plays once it has been opened, and can then be saved', async () => {
    const { files, came } = device();
    const { root, press } = await page([sealed('v', 'video', 'clip.mp4', { durationMs: 61_000 })], files);
    expect(root.querySelector('[data-play="v"] img')!.getAttribute('src')).toBe('blob:v-still');
    expect(root.querySelector('video')).toBeNull();
    const played = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => undefined);
    await press('[data-play="v"]');
    expect(root.querySelector('[data-video="v"]')!.textContent).toContain('Đang tải và mở…');
    await came('v', 'video/mp4');
    await flush();
    expect(root.querySelector('video')!.getAttribute('src')).toBe('blob:v');
    expect(played).toHaveBeenCalledTimes(1);
    await press('[data-msg="id1"] button[data-menu]');
    await press('button[data-save]');
    expect(saved).toEqual([{ href: 'blob:v', name: 'clip.mp4' }]);
  });

  it('E2E-5: a video that is not one by its first bytes is only saved, never played', async () => {
    const { files, came } = device();
    const { root, press } = await page([sealed('v', 'video', 'clip.mp4')], files);
    await press('[data-play="v"]');
    await came('v', 'application/octet-stream');
    expect(root.querySelector('video')).toBeNull();
    expect(root.querySelector('[data-file="v"]')).not.toBeNull();
  });

  it.each([['an error', 'error'], ['no picture', 'loadedmetadata']])('MED-9: an opened video that this device cannot play (%s) says so and is saved instead', async (_how, event) => {
    const { files, came } = device();
    const { root, press } = await page([sealed('v', 'video', 'clip.mp4')], files);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => undefined);
    await press('[data-play="v"]');
    await came('v', 'video/mp4');
    root.querySelector('video')!.dispatchEvent(new Event(event));
    await flush();
    expect(root.querySelector('video')).toBeNull();
    expect(root.querySelector('[data-file="v"]')!.textContent).toContain('Không phát được trên thiết bị này');
    await press('[data-file="v"]');
    expect(saved).toEqual([{ href: 'blob:v', name: 'clip.mp4' }]);
  });

  it('E2E-77: a sound is played here once opened', async () => {
    const { files, came } = device();
    const { root, press } = await page([sealed('s', 'file', 'ghi âm.wav')], files);
    const played = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => undefined);
    expect(root.querySelector('audio')).toBeNull();
    await press('[data-sound="s"]');
    await came('s', 'audio/wav');
    await flush();
    expect(root.querySelector('[data-audio="s"] audio')!.getAttribute('src')).toBe('blob:s');
    expect(root.querySelector('[data-audio="s"] a[download]')!.getAttribute('href')).toBe('blob:s');
    expect(played).toHaveBeenCalledTimes(1);
  });

  it('E2E-77: the list of files and the viewer open them the same way', async () => {
    const { files, came } = device();
    const video = sealed('v', 'video', 'clip.mp4');
    const item = (attachment: HeldAttachment) => ({ attachment, messageId: 'id1', seq: 1, createdAt: '2026-11-24T09:00:00Z', sender: { id: 'mom', displayName: 'Mẹ' }, body: '' });
    const { root, press } = await page([video], files, {
      media: async (_c: string, kind: string) => ok({ items: kind === 'image' ? [item(video)] : [item(sealed('a', 'file', 'sổ.pdf'))], hasMore: false }),
    });
    await press('[data-info-page-open]');
    await press('[data-group-row="media"]');
    await press('[data-info-pic="v"]');
    await press('[data-viewer] [data-play="v"]');
    await came('v', 'video/mp4');
    expect(root.querySelector('[data-viewer] video')!.getAttribute('src')).toBe('blob:v');
    expect(root.querySelector('[data-viewer-download]')!.getAttribute('href')).toBe('blob:v');
    await press('[data-viewer-close]');
    await press('[data-info-files] [data-file="a"]');
    await came('a', 'application/octet-stream');
    expect(saved).toEqual([{ href: 'blob:a', name: 'sổ.pdf' }]);
  });

  it('E2E-80: what a chat held is let go once the person is no longer in it', async () => {
    const { files } = device();
    const chats = [chat(C1, 'Minh', { lastSeq: 1 })];
    const { handlers } = await page([sealed('a', 'file', 'sổ.pdf')], files, { conversations: async () => ok([...chats]) });
    expect([...files.keep.mock.lastCall![0]]).toContain('a');
    chats.length = 0;
    handlers().conversations();
    await flush();
    await flush();
    expect([...files.keep.mock.lastCall![0]]).toEqual([]);
  });

  it('E2E-77: a video chosen for it is made ready here, and goes up with its still picture, nothing following unsealed', async () => {
    const { files } = device();
    const poster = new Blob(['p'], { type: 'image/jpeg' });
    const upload = vi.fn(async (_c: string, _f: File, _p: unknown, _poster?: Blob | null) => ok(sealed('v', 'video', 'clip.mp4')));
    const setPoster = vi.fn();
    const prepareVideo = vi.fn(async () => ({ video: new Blob(['made']), poster }));
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], encrypted: true, files, api: { upload, setPoster }, prepareVideo });
    await flush();
    const chooser = root.querySelector<HTMLInputElement>('input[name="gallery"]')!;
    Object.defineProperty(chooser, 'files', { configurable: true, value: [new File(['x'], 'clip.mov', { type: 'video/quicktime' })] });
    chooser.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(upload).toHaveBeenCalled());
    await flush();
    expect(upload.mock.calls[0]![1].name).toBe('clip.mp4');
    expect(upload.mock.calls[0]![3]).toBe(poster);
    expect(setPoster).not.toHaveBeenCalled();
  });
});
