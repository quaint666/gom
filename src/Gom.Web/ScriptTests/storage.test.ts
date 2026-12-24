import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mountStorage } from '../Scripts/pages/storage.js';
import { formatSize } from '../Scripts/text.js';
import { fail, fakeApi, flush, ok, text } from './helpers.js';

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

const owner = { gomId: 'boss', displayName: 'Boss', isOwner: true };
const MB = 1024 * 1024;
const storage = {
  disk: { total: 25 * 1024 * MB, free: 15 * 1024 * MB }, database: 9 * MB, uploadsFolder: 14 * MB,
  pictures: { count: 29, bytes: 1.2 * MB }, videos: { count: 2, bytes: 30 * MB }, files: { count: 4, bytes: 12 * MB },
  direct: { conversations: 2, messages: 180, files: 33, bytes: 13 * MB },
  groups: [
    { id: 'g1', title: 'Nhà mình', members: 4, messages: 30, files: 0, bytes: 0 },
    { id: 'g2', title: 'Bỏ trống', members: 0, messages: 5, files: 1, bytes: 2 * MB },
  ],
  people: [{ gomId: 'lan', displayName: 'Lan', deleted: false, files: 33, bytes: 13 * MB }, { gomId: 'x1', displayName: 'Tài khoản đã xóa', deleted: true, files: 1, bytes: MB }],
};

function api(extra = {}) {
  return fakeApi({ me: vi.fn(async () => ok(owner)), storage: vi.fn(async () => ok(storage)), ...extra });
}

describe('storage page', () => {
  it('SET-3: sends a member away', async () => {
    const go = vi.fn();
    mountStorage(root, fakeApi({ me: vi.fn(async () => ok({ ...owner, isOwner: false })) }), go);
    await flush();
    expect(go).toHaveBeenCalledWith('/');
  });

  it('OWN-2: shows the disk, the folder, the database and the totals', async () => {
    mountStorage(root, api(), vi.fn());
    await flush();
    expect(text(root.querySelector('[data-total="disk"]')!)).toContain('Còn trống 15 GB / 25 GB');
    expect(text(root.querySelector('[data-total="folder"]')!)).toContain('14 MB');
    expect(text(root.querySelector('[data-total="database"]')!)).toContain('9 MB');
    expect(text(root.querySelector('[data-total="files"]')!)).toContain('4 · 12 MB');
    expect(text(root.querySelector('[data-total="videos"]')!)).toContain('Video đã gửi');
    expect(text(root.querySelector('[data-total="videos"]')!)).toContain('2 · 30 MB');
  });

  it('OWN-2: counts one-to-one chats together, with no names', async () => {
    mountStorage(root, api(), vi.fn());
    await flush();
    expect(text(root.querySelector('[data-total="direct"]')!)).toContain('2 cuộc trò chuyện');
    expect(text(root.querySelector('[data-total="direct"]')!)).toContain('180 tin nhắn · 33 ảnh, video và tệp · 13 MB');
  });

  it('OWN-2: lists people, marking a deleted account', async () => {
    mountStorage(root, api(), vi.fn());
    await flush();
    expect(text(root.querySelector('[data-person="lan"]')!)).toContain('@lan · 33 ảnh, video và tệp');
    expect(text(root.querySelector('[data-person="x1"]')!)).toContain('Đã xóa');
  });

  it('OWN-3: offers to delete only a group nobody is in, and asks once more first', async () => {
    const a = api();
    mountStorage(root, a, vi.fn());
    await flush();
    expect(root.querySelector('[data-group="g1"] button')).toBeNull();
    const empty = root.querySelector('[data-group="g2"]')!;
    expect(text(empty)).toContain('Không còn ai');
    root.querySelector<HTMLButtonElement>('[data-group="g2"] [data-delete-group]')!.click();
    await flush();
    expect(a.deleteEmptyGroup).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('[data-group="g2"] [data-cancel-delete]')!.click();
    await flush();
    expect(root.querySelector('[data-group="g2"] [data-confirm-delete]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-group="g2"] [data-delete-group]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group="g2"] [data-confirm-delete]')!.click();
    await flush();
    expect(a.deleteEmptyGroup).toHaveBeenCalledWith('g2');
    expect(a.storage).toHaveBeenCalledTimes(2);
  });

  it('OWN-3: says why a delete was refused', async () => {
    mountStorage(root, api({ deleteEmptyGroup: vi.fn(async () => fail('group_not_empty', 409)) }), vi.fn());
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group="g2"] [data-delete-group]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-group="g2"] [data-confirm-delete]')!.click();
    await flush();
    expect(text(root)).toContain('Nhóm này vẫn còn thành viên.');
  });

  describe('trimming pictures and files', () => {
    const preview = { pictures: { count: 120, bytes: 400 * MB }, videos: { count: 2, bytes: 60 * MB }, files: { count: 3, bytes: 10 * MB }, conversations: 5, before: '2026-01-01T09:30:00+00:00' };
    const set = (selector: string, value: string) => {
      const el = root.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
      el.value = value;
      el.dispatchEvent(new Event(el instanceof HTMLSelectElement || el.type !== 'text' ? 'change' : 'input', { bubbles: true }));
    };
    const click = async (selector: string) => { root.querySelector<HTMLButtonElement>(selector)!.click(); await flush(); };
    const pickKind = async (value: string) => { const r = root.querySelector<HTMLInputElement>(`[data-trim-kind] input[value="${value}"]`)!; r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); await flush(); };
    const pickPlace = async (id: string, value: string) => { await click(`[data-picker="${id}"] [data-value="${value}"]`); };

    it('OWN-4: can trim videos alone', async () => {
      const a = api({ trimPreview: vi.fn(async () => ok(preview)) });
      mountStorage(root, a, vi.fn());
      await flush();
      await click('[data-open-trim-files]');
      expect([...root.querySelectorAll<HTMLInputElement>('[data-trim-kind] input')].map((o) => o.value)).toEqual(['all', 'image', 'video', 'file']);
      set('#trim-day', '2026-01-01'); await flush();
      await pickKind('video');
      await click('[data-trim-preview]');
      expect(a.trimPreview).toHaveBeenCalledWith(expect.objectContaining({ kind: 'video' }));
    });

    it('OWN-4: previews the chosen rule, then trims only after Delete is typed exactly', async () => {
      const a = api({ trimPreview: vi.fn(async () => ok(preview)), trimFiles: vi.fn(async () => ok(preview)) });
      mountStorage(root, a, vi.fn());
      await flush();
      await click('[data-open-trim-files]');
      expect(root.querySelector<HTMLButtonElement>('[data-trim-preview]')!.disabled).toBe(true);   // no date yet
      set('#trim-day', '2026-01-01'); await flush();
      await pickKind('image');
      await pickPlace('trim-where', 'g1');
      set('#trim-min', '1.5'); await flush();
      await click('[data-trim-preview]');

      const rule = { before: new Date('2026-01-02T00:00').toISOString(), kind: 'image', where: 'g1', announcements: false, minBytes: Math.round(1.5 * MB) };   // the chosen day counts: up to its end
      expect(a.trimPreview).toHaveBeenCalledWith(rule);
      expect(text(root.querySelector('[data-trim-summary]')!)).toBe('Sẽ xóa vĩnh viễn 120 ảnh (400 MB), 2 video (60 MB) và 3 tệp (10 MB) trong 5 cuộc trò chuyện.');

      const go = () => root.querySelector<HTMLButtonElement>('[data-trim-confirm]')!;
      expect(go().disabled).toBe(true);
      for (const typed of ['delete', 'Delete ', 'Xóa']) { set('#trim-confirm', typed); await flush(); expect(go().disabled).toBe(true); }
      set('#trim-confirm', 'Delete'); await flush();
      expect(go().disabled).toBe(false);
      await click('[data-trim-confirm]');
      expect(a.trimFiles).toHaveBeenCalledWith({ ...rule, before: preview.before }, 'Delete');   // where the preview cut
      expect(text(root.querySelector('[data-trim-done]')!)).toBe('Đã xóa 120 ảnh (400 MB), 2 video (60 MB) và 3 tệp (10 MB) trong 5 cuộc trò chuyện.');
      expect(root.querySelector('[data-trim-confirm]')).toBeNull();
      expect(a.storage).toHaveBeenCalledTimes(2);
    });

    it('OWN-4: drops the preview when a choice changes, so what is confirmed is what was previewed', async () => {
      mountStorage(root, api({ trimPreview: vi.fn(async () => ok(preview)) }), vi.fn());
      await flush();
      await click('[data-open-trim-files]');
      set('#trim-day', '2026-01-01'); await flush();
      await click('[data-trim-preview]');
      set('#trim-confirm', 'Delete'); await flush();
      await pickKind('file');
      expect(root.querySelector('[data-trim-summary]')).toBeNull();
      expect(root.querySelector('[data-trim-confirm]')).toBeNull();
    });

    it('OWN-4: says so when nothing matches, and offers no delete', async () => {
      const none = { pictures: { count: 0, bytes: 0 }, videos: { count: 0, bytes: 0 }, files: { count: 0, bytes: 0 }, conversations: 0, before: '2026-01-01T09:30:00+00:00' };
      mountStorage(root, api({ trimPreview: vi.fn(async () => ok(none)) }), vi.fn());
      await flush();
      await click('[data-open-trim-files]');
      set('#trim-day', '2026-01-01'); await flush();
      await click('[data-trim-preview]');
      expect(text(root.querySelector('[data-trim-none]')!)).toBe('Không có ảnh hay tệp nào khớp.');
      expect(root.querySelector('[data-trim-confirm]')).toBeNull();
    });

    it('OWN-4: asks for the day it is "sent up to and including"', async () => {
      mountStorage(root, api(), vi.fn());
      await flush();
      await click('[data-open-trim-files]');
      const first = text(root.querySelector('label[for="trim-day"]')!);
      await click('[data-storage-back]');
      await click('[data-open-trim-messages]');
      expect([first, text(root.querySelector('label[for="mtrim-day"]')!)]).toEqual(['Gửi đến hết ngày', 'Gửi đến hết ngày']);
    });

    it('OWN-4: offers every group, and one-to-one chats only together', async () => {
      mountStorage(root, api(), vi.fn());
      await flush();
      await click('[data-open-trim-files]');
      const options = [...root.querySelectorAll<HTMLElement>('[data-picker="trim-where"] [data-value]')].map((o) => [o.dataset.value, text(o)]);
      expect(options).toEqual([['all', 'Mọi cuộc trò chuyện'], ['direct', 'Mọi trò chuyện 1-1'], ['g1', 'Nhóm: Nhà mình'], ['g2', 'Nhóm: Bỏ trống']]);
    });
  });

  describe('trimming messages', () => {
    const result = { messages: 347, pictures: { count: 120, bytes: 400 * MB }, videos: { count: 2, bytes: 60 * MB }, files: { count: 3, bytes: 10 * MB }, conversations: 5, before: '2026-01-01T09:30:00+00:00' };
    const set = (selector: string, value: string) => {
      const el = root.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
      el.value = value;
      el.dispatchEvent(new Event(el instanceof HTMLSelectElement || el.type !== 'text' ? 'change' : 'input', { bubbles: true }));
    };
    const click = async (selector: string) => { root.querySelector<HTMLButtonElement>(selector)!.click(); await flush(); };
    const pickPlace = async (id: string, value: string) => { await click(`[data-picker="${id}"] [data-value="${value}"]`); };

    it('OWN-4: previews, then trims only after Delete is typed exactly, and says what went', async () => {
      const a = api({ trimMessagesPreview: vi.fn(async () => ok(result)), trimMessages: vi.fn(async () => ok(result)) });
      mountStorage(root, a, vi.fn());
      await flush();
      await click('[data-open-trim-messages]');
      expect(root.querySelector<HTMLButtonElement>('[data-mtrim-preview]')!.disabled).toBe(true);
      set('#mtrim-day', '2026-01-01'); await flush();
      await pickPlace('mtrim-where', 'direct');
      await click('[data-mtrim-preview]');
      const rule = { before: new Date('2026-01-02T00:00').toISOString(), where: 'direct', announcements: false };
      expect(a.trimMessagesPreview).toHaveBeenCalledWith(rule);
      expect(text(root.querySelector('[data-mtrim-summary]')!)).toBe('Sẽ xóa vĩnh viễn 347 tin nhắn, kèm 120 ảnh (400 MB), 2 video (60 MB) và 3 tệp (10 MB), trong 5 cuộc trò chuyện.');
      const go = () => root.querySelector<HTMLButtonElement>('[data-mtrim-confirm]')!;
      set('#mtrim-confirm', 'delete'); await flush();
      expect(go().disabled).toBe(true);
      set('#mtrim-confirm', 'Delete'); await flush();
      await click('[data-mtrim-confirm]');
      expect(a.trimMessages).toHaveBeenCalledWith({ ...rule, before: result.before }, 'Delete');
      expect(text(root.querySelector('[data-mtrim-done]')!)).toBe('Đã xóa 347 tin nhắn, kèm 120 ảnh (400 MB), 2 video (60 MB) và 3 tệp (10 MB), trong 5 cuộc trò chuyện.');
      expect(a.trimFiles).not.toHaveBeenCalled();
    });

    it('OWN-4: drops the preview when a choice changes, and says so when nothing matches', async () => {
      const none = { messages: 0, pictures: { count: 0, bytes: 0 }, videos: { count: 0, bytes: 0 }, files: { count: 0, bytes: 0 }, conversations: 0, before: '2026-01-01T09:30:00+00:00' };
      mountStorage(root, api({ trimMessagesPreview: vi.fn(async () => ok(none)) }), vi.fn());
      await flush();
      await click('[data-open-trim-messages]');
      set('#mtrim-day', '2026-01-01'); await flush();
      await click('[data-mtrim-preview]');
      expect(text(root.querySelector('[data-mtrim-none]')!)).toBe('Không có tin nhắn nào khớp.');
      await pickPlace('mtrim-where', 'g1');
      expect(root.querySelector('[data-mtrim-none]')).toBeNull();
    });
  });

  it.each([
    ['trim', 'trimPreview', 'trimFiles', 'data-open-trim-files'], ['mtrim', 'trimMessagesPreview', 'trimMessages', 'data-open-trim-messages'],
  ])('UX-14: a refused clean-up does not say it was done (%s)', async (form, previewing, deleting, open) => {
    const some = { count: 1, bytes: 10 };
    const found = { messages: 1, pictures: some, videos: some, files: some, conversations: 1, before: '2026-01-01T09:30:00+00:00' };
    const refused = vi.fn(async () => fail('server', 500));
    mountStorage(root, api({ [previewing]: vi.fn(async () => ok(found)), [deleting]: refused }), vi.fn());
    await flush();
    const click = async (selector: string) => { root.querySelector<HTMLButtonElement>(selector)!.click(); await flush(); };
    const change = async (selector: string, value: string) => {
      const input = root.querySelector<HTMLInputElement>(selector)!;
      input.value = value;
      for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
      await flush();
    };
    await click(`[${open}]`);
    await change(`#${form}-day`, '2026-01-01');
    await click(`[data-${form}-preview]`);
    await change(`#${form}-confirm`, 'Delete');
    await click(`[data-${form}-confirm]`);
    expect(refused).toHaveBeenCalled();
    expect(root.querySelector(`[data-${form}-done]`)).toBeNull();
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it.each([
    ['trim', 'trimPreview'], ['mtrim', 'trimMessagesPreview'],
  ])('OWN-9: offers to take the announcements only when clearing everywhere, unticked, and a tick drops the preview (%s)', async (form, method) => {
    const nothing = { count: 0, bytes: 0 };
    const spy = vi.fn(async () => ok({ messages: 0, pictures: nothing, videos: nothing, files: nothing, conversations: 0, before: '2026-01-01T09:30:00+00:00' }));
    mountStorage(root, api({ [method]: spy }), vi.fn());
    await flush();
    const click = async (selector: string) => { root.querySelector<HTMLButtonElement>(selector)!.click(); await flush(); };
    await click(form === 'trim' ? '[data-open-trim-files]' : '[data-open-trim-messages]');
    const el = <T extends Element>(s: string) => root.querySelector<T & HTMLElement>(s)!;
    const change = async (s: string, value: string) => { el<HTMLInputElement>(s).value = value; el(s).dispatchEvent(new Event('change', { bubbles: true })); await flush(); };
    const preview = async () => { el<HTMLButtonElement>(`[data-${form}-preview]`).click(); await flush(); };
    const tick = () => el<HTMLInputElement>(`#${form}-announcements`);

    expect(tick().checked).toBe(false);
    expect(text(el(`label[for="${form}-announcements"]`))).toBe('Dọn cả kênh Thông báo');
    await change(`#${form}-day`, '2026-01-01');
    await preview();
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ where: 'all', announcements: false }));
    expect(el(`[data-${form}-none]`)).not.toBeNull();
    tick().click(); await flush();
    expect(root.querySelector(`[data-${form}-none]`)).toBeNull();
    await preview();
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ announcements: true }));
    await click(`[data-picker="${form}-where"] [data-value="direct"]`);
    expect(root.querySelector(`#${form}-announcements`)).toBeNull();
  });

  it('OWN-2: keeps the two clean-ups off the page of totals: a row each, each opening a page of its own with a way back', async () => {
    mountStorage(root, api(), vi.fn());
    await flush();
    expect(root.querySelector('[data-trim], [data-mtrim]')).toBeNull();
    expect([...root.querySelectorAll('[data-cleanups] button')].map((b) => text(b))).toEqual(['Dọn ảnh và tệp', 'Dọn tin nhắn']);
    root.querySelector<HTMLButtonElement>('[data-open-trim-messages]')!.click(); await flush();
    expect(root.querySelector('[data-mtrim]')).not.toBeNull();
    expect(root.querySelector('[data-trim]')).toBeNull();
    expect(root.querySelector('[data-total="disk"]')).toBeNull();   // the totals are not on this page
    root.querySelector<HTMLButtonElement>('[data-storage-back]')!.click(); await flush();
    expect(root.querySelector('[data-mtrim]')).toBeNull();
    expect(root.querySelector('[data-total="disk"]')).not.toBeNull();
  });

  it.each([
    ['trim', 'trimPreview', 'data-open-trim-files'], ['mtrim', 'trimMessagesPreview', 'data-open-trim-messages'],
  ])('OWN-4: a preview that answers after a choice changed is not shown, so the old counts never stand beside new choices (%s)', async (form, method, opener) => {
    const nothing = { count: 0, bytes: 0 };
    let answer!: (v: unknown) => void;
    const spy = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    mountStorage(root, api({ [method]: spy }), vi.fn());
    await flush();
    const click = async (selector: string) => { root.querySelector<HTMLButtonElement>(selector)!.click(); await flush(); };
    const day = async (value: string) => { const el = root.querySelector<HTMLInputElement>(`#${form}-day`)!; el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); await flush(); };
    await click(`[${opener}]`);
    await day('2026-01-01');
    await click(`[data-${form}-preview]`);
    await day('2026-03-01');   // changed while the first preview is still on its way
    answer(ok({ messages: 5, pictures: { count: 1, bytes: MB }, videos: nothing, files: nothing, conversations: 1, before: '2026-01-02T00:00:00+00:00' }));
    await flush();
    expect(root.querySelector(`[data-${form}-summary]`)).toBeNull();
    expect(root.querySelector(`[data-${form}-confirm]`)).toBeNull();
    expect(root.querySelector<HTMLButtonElement>(`[data-${form}-preview]`)!.disabled).toBe(false);
  });

  // no requirement: a helper whose result other tests check
  it('writes sizes up to gigabytes', () => {
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(3 * MB)).toBe('3 MB');
    expect(formatSize(1.5 * 1024 * MB)).toBe('1,5 GB');
  });
});
