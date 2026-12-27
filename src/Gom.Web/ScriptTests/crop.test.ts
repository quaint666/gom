// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_ZOOM, chooseCrop, clampView, cropOf, isMoving, zoomTo } from '../Scripts/crop.js';

const wide = { width: 800, height: 400, window: 280 };
const dialog = () => document.querySelector<HTMLDialogElement>('[data-crop]');
const press = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!.click();
const until = async (done: () => boolean) => { for (let i = 0; i < 50 && !done(); i++) await new Promise((r) => setTimeout(r, 5)); };
const jpeg = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], 'me.jpg', { type: 'image/jpeg' });
const gif = () => new File([new TextEncoder().encode('GIF89a......')], 'meo.gif', { type: 'image/gif' });
/** jsdom loads no pictures: say how big this one is. */
const load = (width: number, height: number) => {
  const img = document.querySelector<HTMLImageElement>('[data-crop-image]')!;
  Object.defineProperty(img, 'naturalWidth', { value: width, configurable: true });
  Object.defineProperty(img, 'naturalHeight', { value: height, configurable: true });
  img.dispatchEvent(new Event('load'));
};
const opened = async (file: File) => { const chosen = chooseCrop(file); await until(() => document.querySelector('[data-crop-image]') !== null); return { chosen }; };

afterEach(async () => { document.querySelector<HTMLButtonElement>('[data-crop-cancel]')?.click(); document.body.innerHTML = ''; });

describe('crop: the square', () => {
  it('MED-13: starts as the largest one in the middle', () => {
    expect(cropOf({ zoom: 1, dx: 0, dy: 0 }, wide)).toEqual({ x: 0.25, y: 0, size: 1 });
  });

  it('MED-13: follows the picture as it is dragged, and never leaves it', () => {
    expect(cropOf(clampView({ zoom: 1, dx: 9999, dy: 9999 }, wide), wide)).toEqual({ x: 0, y: 0, size: 1 });   // dragged right: the left edge shows
    expect(cropOf(clampView({ zoom: 1, dx: -9999, dy: 0 }, wide), wide)).toEqual({ x: 0.5, y: 0, size: 1 });
  });

  it('MED-13: gets smaller as the picture is made bigger, about its middle', () => {
    expect(cropOf(zoomTo({ zoom: 1, dx: 0, dy: 0 }, 2, wide), wide)).toEqual({ x: 0.375, y: 0.25, size: 0.5 });
  });

  it('MED-13: zooms no further out than the whole shorter side, and no further in than four times', () => {
    expect(MAX_ZOOM).toBe(4);
    expect(zoomTo({ zoom: 1, dx: 0, dy: 0 }, 0.2, wide).zoom).toBe(1);
    expect(zoomTo({ zoom: 1, dx: 0, dy: 0 }, 99, wide).zoom).toBe(4);
  });

  // no requirement: a helper whose result other tests check
  it('knows a picture that moves: any GIF, and a WebP with frames', () => {
    const webp = (flags: number) => 'RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0' + String.fromCharCode(flags);
    expect(isMoving('GIF89a')).toBe(true);
    expect(isMoving(webp(0x02))).toBe(true);
    expect(isMoving(webp(0x10))).toBe(false);
    expect(isMoving('\xff\xd8\xff')).toBe(false);
  });
});

describe('crop: a cover, wider than it is high', () => {
  const strip = { width: 800, height: 800, window: 480, ratio: 8 / 3 };

  it('MED-13: starts as the largest strip in the middle, and never leaves the picture', () => {
    expect(cropOf({ zoom: 1, dx: 0, dy: 0 }, strip)).toEqual({ x: 0, y: 0.3125, size: 1 });
    expect(cropOf(clampView({ zoom: 1, dx: 9999, dy: 9999 }, strip), strip)).toEqual({ x: 0, y: 0, size: 1 });
    expect(cropOf(clampView({ zoom: 1, dx: 0, dy: -9999 }, strip), strip)).toEqual({ x: 0, y: 0.625, size: 1 });
  });

  it('MED-13: gets smaller as the picture is made bigger', () => {
    expect(cropOf(zoomTo({ zoom: 1, dx: 0, dy: 0 }, 2, strip), strip)).toEqual({ x: 0.25, y: 0.40625, size: 0.5 });
  });

  it('MED-13: is cut in its own dialog', async () => {
    const chosen = chooseCrop(jpeg(), 'cover');
    await until(() => document.querySelector('[data-crop-image]') !== null);
    expect(dialog()!.textContent).toContain('Cắt ảnh bìa');
    load(800, 800);
    press('[data-crop-save]');
    expect(await chosen).toEqual({ crop: { x: 0, y: 0.3125, size: 1 } });
  });

  it('MED-13: takes no moving picture, and says so', async () => {
    const chosen = chooseCrop(gif(), 'cover');
    await until(() => dialog() !== null);
    expect(dialog()!.querySelector('[role="alert"]')!.textContent).toContain('ảnh động');
    expect(dialog()!.querySelector<HTMLButtonElement>('[data-crop-save]')!.disabled).toBe(true);
    press('[data-crop-cancel]');
    expect(await chosen).toBeNull();
  });
});

describe('crop: the dialog', () => {
  it('MED-13: gives the square chosen when saved, and goes away', async () => {
    const { chosen } = await opened(jpeg());
    expect(document.querySelector('[data-crop-image]')!.getAttribute('src')).toMatch(/^data:image\/jpeg;base64,/);
    load(800, 400);
    press('[data-crop-save]');
    expect(await chosen).toEqual({ crop: { x: 0.25, y: 0, size: 1 } });
    expect(dialog()).toBeNull();
  });

  it('MED-13: zooms with its slider', async () => {
    const { chosen } = await opened(jpeg());
    load(800, 400);
    const slider = document.querySelector<HTMLInputElement>('[data-crop-zoom]')!;
    slider.value = '2';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    press('[data-crop-save]');
    expect(await chosen).toEqual({ crop: { x: 0.375, y: 0.25, size: 0.5 } });
  });

  it('MED-13: gives nothing on "Hủy"', async () => {
    const { chosen } = await opened(jpeg());
    press('[data-crop-cancel]');
    expect(await chosen).toBeNull();
    expect(dialog()).toBeNull();
  });

  it('MED-13: Escape gives nothing, and another key leaves the dialog open', async () => {
    const { chosen } = await opened(jpeg());
    const press_ = (key: string) => dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    press_('a');
    expect(dialog()).not.toBeNull();
    press_('Escape');
    expect(await chosen).toBeNull();
    expect(dialog()).toBeNull();
  });

  it('MED-13: asks for no square when the picture was never read, so the server takes the middle', async () => {
    const { chosen } = await opened(jpeg());
    press('[data-crop-save]');
    expect(await chosen).toEqual({});
  });

  it('MED-13: shows a moving picture as it is, with nothing to cut', async () => {
    const { chosen } = await opened(gif());
    load(40, 30);
    expect(document.querySelector('[data-crop-zoom]')).toBeNull();
    expect(dialog()!.textContent).toContain('Ảnh động được giữ nguyên');
    press('[data-crop-save]');
    expect(await chosen).toEqual({});
  });
});
