import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, fail, flush, ok, text } from './helpers.js';
import { mountMyStickers } from '../Scripts/pages/mystickers.js';
import { limits } from '../Scripts/limits.js';

const code = 'c-0f8fad5bd9cb469fa16570867728950e';
const pack = (over: Record<string, unknown> = {}) => ({ id: 'p1', name: 'Mèo nhà mình', standard: false, mine: true, saved: false, hidden: false, maker: 'Bạn', stickers: [{ id: 's1', code }], ...over });

describe('my stickers', () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); history.replaceState(null, '', '/settings/mystickers'); });
  const api = (over: Record<string, unknown> = {}) => fakeApi(over as never);
  const mount = (a: ReturnType<typeof api>, packId: string | null = null) => mountMyStickers(root, a, { pack: packId, changed: vi.fn() });

  it('MED-16: says there is nothing yet, with both ways to get some', async () => {
    mount(api());
    await flush(); await flush();
    expect(text(root.querySelector('[data-no-packs]')!)).toContain('Chưa có bộ nhãn dán nào');
    expect(root.querySelector('[data-new-pack]')).not.toBeNull();
  });

  it('MED-16: lists the packs you made, the ones you saved, and the standard ones you hid, with how many more you can make', async () => {
    const saved = pack({ id: 'p2', name: 'Bữa cơm', mine: false, saved: true, maker: 'Chị Hai', stickers: [{ id: 's2', code: 'c-1f8fad5bd9cb469fa16570867728950e' }] });
    const hidden = pack({ id: 'p3', name: 'Nhà mình', mine: false, standard: true, hidden: true, maker: 'Bí Nhà' });
    const stickerPacks = vi.fn(async () => ok([pack(), saved, hidden]));
    const unsaveStickerPack = vi.fn(async () => ok(undefined));
    const showStickerPack = vi.fn(async () => ok(undefined));
    mount(api({ stickerPacks, unsaveStickerPack, showStickerPack }));
    await flush(); await flush();
    expect(text(root.querySelector('[data-my-packs]')!)).toContain('Mèo nhà mình');
    expect(text(root.querySelector('[data-saved-packs]')!)).toContain('Của Chị Hai · 1 nhãn dán');
    expect(text(root.querySelector('[data-hidden-packs]')!)).toContain('Nhà mình');
    expect(text(root.querySelector('[data-can-make]')!)).toBe('Còn tạo thêm được 9 bộ.');
    root.querySelector<HTMLButtonElement>('[data-unsave="p2"]')!.click();
    await flush();
    expect(unsaveStickerPack).toHaveBeenCalledWith('p2');
    root.querySelector<HTMLButtonElement>('[data-show="p3"]')!.click();
    await flush();
    expect(showStickerPack).toHaveBeenCalledWith('p3');
  });

  it('MED-16: another person’s pack that was not saved is not listed as saved', async () => {
    const other = pack({ id: 'p4', name: 'Của người khác', mine: false, saved: false, maker: 'Ai đó' });
    mount(api({ stickerPacks: vi.fn(async () => ok([pack(), other])) }));
    await flush();
    await flush();
    expect(text(root)).not.toContain('Của người khác');
  });

  it('MED-16: makes a pack: the name first, then the picture goes into it, and Done keeps it', async () => {
    const createStickerPack = vi.fn(async () => ok({ id: 'p9', name: 'Mèo', stickers: [] }));
    const addSticker = vi.fn(async () => ok({ id: 's9', code }));
    mount(api({ createStickerPack, addSticker }));
    await flush(); await flush();
    root.querySelector<HTMLButtonElement>('[data-new-pack]')!.click();
    await flush();
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    const input = root.querySelector<HTMLInputElement>('[data-add-stickers] input')!;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(text(root.querySelector('[data-name-first]')!)).toBe('Hãy đặt tên cho bộ trước.');
    expect(createStickerPack).not.toHaveBeenCalled();
    const name = root.querySelector<HTMLInputElement>('#pack-name')!;
    name.value = 'Mèo'; name.dispatchEvent(new Event('input', { bubbles: true }));
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush(); await flush(); await flush();
    expect(createStickerPack).toHaveBeenCalledWith('Mèo');
    expect(addSticker).toHaveBeenCalledWith('p9', file);
    expect(text(root)).toContain('Nhãn dán · 1/100');
    expect(text(root.querySelector('[data-pack-told]')!)).toContain('Chủ Gom cũng xem được mọi bộ');
  });

  it('MED-16: says why a picture was turned away', async () => {
    mount(api({ stickerPacks: vi.fn(async () => ok([pack()])), addSticker: vi.fn(async () => fail('pack_full', 400)) }), 'p1');
    await flush(); await flush();
    const input = root.querySelector<HTMLInputElement>('[data-add-stickers] input')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.png', { type: 'image/png' })], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush(); await flush(); await flush();
    expect(text(root)).toContain('Bộ này đã đủ 100 nhãn dán.');
  });

  it('MED-52: a picture too large for a sticker is said under the pictures, with the sticker limit, and is not sent', async () => {
    const addSticker = vi.fn(async () => ok({ id: 's9', code }));
    mount(api({ stickerPacks: vi.fn(async () => ok([pack()])), addSticker }), 'p1');
    await flush(); await flush();
    const input = root.querySelector<HTMLInputElement>('[data-add-stickers] input')!;
    Object.defineProperty(input, 'files', { value: [new File([new Uint8Array(limits().stickerBytes + 1)], 'a.png', { type: 'image/png' })], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush(); await flush(); await flush();
    const said = root.querySelector('[role="alert"]')!;
    expect(text(said)).toBe('Ảnh quá lớn để làm nhãn dán (tối đa 1 MB).');
    expect(root.querySelector('[data-pack-grid]')!.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(addSticker).not.toHaveBeenCalled();
  });

  it('MED-16: opens the pack asked for, takes a sticker out, renames it on Done, and deletes it only after asking', async () => {
    const deleteSticker = vi.fn(async () => ok(undefined));
    const renameStickerPack = vi.fn(async () => ok(undefined));
    const deleteStickerPack = vi.fn(async () => ok(undefined));
    mount(api({ stickerPacks: vi.fn(async () => ok([pack()])), deleteSticker, renameStickerPack, deleteStickerPack }), 'p1');
    await flush(); await flush();
    expect(root.querySelector<HTMLInputElement>('#pack-name')!.value).toBe('Mèo nhà mình');
    root.querySelector<HTMLButtonElement>('[data-pack-sticker="s1"] [data-remove-sticker]')!.click();
    await flush();
    expect(deleteSticker).toHaveBeenCalledWith('s1');
    const name = root.querySelector<HTMLInputElement>('#pack-name')!;
    name.value = 'Mèo nhà'; name.dispatchEvent(new Event('input', { bubbles: true }));
    root.querySelector<HTMLButtonElement>('[data-pack-done]')!.click();
    await flush(); await flush();
    expect(renameStickerPack).toHaveBeenCalledWith('p1', 'Mèo nhà');
    root.querySelector<HTMLButtonElement>('[data-edit-pack="p1"]')!.click();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-delete-pack]')!.click();
    await flush();
    expect(deleteStickerPack).not.toHaveBeenCalled();
    expect(text(root.querySelector('[data-question]')!)).toContain('Nhãn dán đã gửi vẫn hiện');
    root.querySelector<HTMLButtonElement>('[data-question-yes]')!.click();
    await flush(); await flush();
    expect(deleteStickerPack).toHaveBeenCalledWith('p1');
  });

  it('MED-16: stops making packs at the limit', async () => {
    const full = Array.from({ length: 10 }, (_, i) => pack({ id: `p${i}`, name: `Bộ ${i}` }));
    mount(api({ stickerPacks: vi.fn(async () => ok(full)) }));
    await flush(); await flush();
    expect(root.querySelector<HTMLButtonElement>('[data-new-pack]')!.disabled).toBe(true);
    expect(text(root.querySelector('[data-can-make]')!)).toContain('Đã đủ số bộ được tạo');
  });
});
