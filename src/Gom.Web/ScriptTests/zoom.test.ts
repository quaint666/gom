// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZOOM_MAX, clampZoom, createZoomer, showPicture, zoomAt, type Box } from '../Scripts/zoom.js';

/** A picture 400 by 300 in the middle of a stage 400 by 800. */
const middle: Box = { stageWidth: 400, stageHeight: 800, left: 0, top: 250, width: 400, height: 300 };
const still = { zoom: 1, x: 0, y: 0 };

describe('zoom: the view', () => {
  it('MED-19: grows about the middle', () => {
    expect(zoomAt(still, 2, { x: 200, y: 400 }, middle)).toEqual({ zoom: 2, x: 0, y: 0 });
  });

  it('MED-19: keeps what is under the pointer under it', () => {
    expect(zoomAt(still, 2, { x: 0, y: 400 }, middle)).toEqual({ zoom: 2, x: 200, y: 0 });
  });

  it('MED-19: goes from the whole picture to four times, no further either way', () => {
    expect(ZOOM_MAX).toBe(4);
    expect(zoomAt(still, 0.3, { x: 0, y: 0 }, middle)).toEqual(still);
    expect(zoomAt(still, 99, { x: 200, y: 400 }, middle).zoom).toBe(4);
  });

  it('MED-19: never drags the picture further than its edge', () => {
    expect(clampZoom({ zoom: 2, x: 9999, y: 9999 }, middle)).toEqual({ zoom: 2, x: 200, y: 0 });   // 600 high in 800: nothing to pan
    expect(clampZoom({ zoom: 4, x: -9999, y: -9999 }, middle)).toEqual({ zoom: 4, x: -600, y: -200 });
  });

  it('MED-19: brings a picture that sits off the middle to the middle as it grows', () => {
    const high: Box = { ...middle, top: 100 };
    expect(clampZoom({ zoom: 2, x: 0, y: 0 }, high).y).toBe(90);
    expect(clampZoom({ zoom: 1, x: 5, y: 5 }, high)).toEqual(still);
  });
});

const size = (el: HTMLElement, values: Record<string, number>) => { for (const [k, v] of Object.entries(values)) Object.defineProperty(el, k, { value: v, configurable: true }); };
const measured = (stage: HTMLElement) => {
  size(stage, { clientWidth: 400, clientHeight: 800 });
  size(stage.querySelector('img')!, { offsetLeft: 0, offsetTop: 250, offsetWidth: 400, offsetHeight: 300 });
};
const pointer = (el: Element, type: string, x: number, y: number, id = 1) =>
  el.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }), { pointerId: id }));

describe('zoom: a picture on its stage', () => {
  const setup = () => {
    document.body.innerHTML = '<div id="stage"><img alt=""></div>';
    const stage = document.getElementById('stage')!;
    measured(stage);
    const changed = vi.fn();
    const zoomer = createZoomer(() => stage, changed);
    for (const [type, handler] of Object.entries({ pointerdown: zoomer.down, pointermove: zoomer.move, pointerup: zoomer.up, wheel: zoomer.wheel, keydown: zoomer.key }))
      stage.addEventListener(type, handler as EventListener);
    return { stage, zoomer, changed, picture: stage.querySelector('img')! };
  };

  it('MED-19: zooms a video put on the stage for it, and no other', () => {
    document.body.innerHTML = '<div id="shared"><video class="screen"></video></div><div id="slide"><video></video></div>';
    const shared = document.getElementById('shared')!, slide = document.getElementById('slide')!;
    for (const stage of [shared, slide]) {
      size(stage, { clientWidth: 400, clientHeight: 800 });
      size(stage.querySelector('video')!, { offsetLeft: 0, offsetTop: 250, offsetWidth: 400, offsetHeight: 300 });
      createZoomer(() => stage, vi.fn()).by(1);
    }
    expect(shared.querySelector('video')!.style.transform).toBe('translate(0px) scale(2)');
    expect(slide.querySelector('video')!.style.transform).toBe('');   // a video in the chat's viewer keeps its own gestures
  });

  it('MED-19: steps up and down by half, says so, and puts the picture back', () => {
    const { zoomer, picture, changed } = setup();
    zoomer.by(0.5);
    expect(picture.style.transform).toBe('translate(0px) scale(1.5)');
    expect(zoomer.percent()).toBe(150);
    expect(changed).toHaveBeenCalled();
    zoomer.by(-0.5);
    expect(picture.style.transform).toBe('');
    expect(zoomer.zoomed()).toBe(false);
  });

  it('MED-19: drags only once zoomed, and then the press that dragged is not a click', () => {
    const { stage, zoomer, picture } = setup();
    pointer(stage, 'pointerdown', 100, 100); pointer(stage, 'pointermove', 50, 100); pointer(stage, 'pointerup', 50, 100);
    expect(picture.style.transform).toBe('');
    expect(zoomer.dragged()).toBe(false);
    zoomer.by(1);
    pointer(stage, 'pointerdown', 100, 100); pointer(stage, 'pointermove', 50, 100); pointer(stage, 'pointerup', 50, 100);
    expect(picture.style.transform).toBe('translate(-50px) scale(2)');
    expect(zoomer.dragged()).toBe(true);
  });

  it('MED-19: zooms with the wheel, but leaves a sideways swipe of an unzoomed picture to the strip', () => {
    const { stage, zoomer } = setup();
    const side = new WheelEvent('wheel', { deltaX: 80, deltaY: 2, cancelable: true, bubbles: true });
    stage.dispatchEvent(side);
    expect(side.defaultPrevented).toBe(false);
    const up = new WheelEvent('wheel', { deltaY: -200, cancelable: true, bubbles: true });
    stage.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(true);
    expect(zoomer.percent()).toBeGreaterThan(100);
  });

  it('MED-19: zooms as two fingers move apart', () => {
    const { zoomer } = setup();
    const fingers = (d: number) => ({ touches: [{ clientX: 200 - d, clientY: 400 }, { clientX: 200 + d, clientY: 400 }], preventDefault: vi.fn(), currentTarget: null });
    zoomer.touchStart(fingers(40) as never);
    const apart = fingers(100);
    zoomer.touchMove(apart as never);
    expect(zoomer.percent()).toBe(250);
    expect(apart.preventDefault).toHaveBeenCalled();
    zoomer.touchEnd({ touches: [] } as never);
  });

  it('MED-19: answers + - and 0', () => {
    const { stage, zoomer } = setup();
    const press = (key: string) => stage.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    press('+'); press('+');
    expect(zoomer.percent()).toBe(200);
    press('-');
    expect(zoomer.percent()).toBe(150);
    press('0');
    expect(zoomer.percent()).toBe(100);
  });
});

describe('zoom: one picture on its own', () => {
  const dialog = () => document.querySelector<HTMLDialogElement>('[data-picture-viewer]');
  const press = (selector: string) => dialog()!.querySelector<HTMLElement>(selector)!.click();
  afterEach(() => { dialog()?.querySelector<HTMLButtonElement>('[data-viewer-close]')?.click(); document.body.innerHTML = ''; });

  it('MED-19: shows it large under its name, to zoom and to save', () => {
    document.body.innerHTML = '';
    showPicture({ src: '/api/covers/c1', name: 'Minh' });
    expect(dialog()!.querySelector('img')!.getAttribute('src')).toBe('/api/covers/c1');
    expect(dialog()!.textContent).toContain('Minh');
    expect(dialog()!.querySelector('[data-viewer-download]')!.getAttribute('href')).toBe('/api/covers/c1');
    measured(dialog()!.querySelector<HTMLElement>('[data-viewer-stage]')!);
    press('[data-zoom-in]');
    expect(dialog()!.querySelector('[data-zoom-level]')!.textContent).toBe('150%');
    press('[data-zoom-out]');
    expect(dialog()!.querySelector('[data-zoom-level]')!.textContent).toBe('100%');
  });

  it('MED-19: closes by its button, Escape, or a press beside an unzoomed picture; only one at a time', () => {
    showPicture({ src: '/a', name: 'A' });
    showPicture({ src: '/b', name: 'B' });
    expect(document.querySelectorAll('[data-picture-viewer]')).toHaveLength(1);
    measured(dialog()!.querySelector<HTMLElement>('[data-viewer-stage]')!);
    press('[data-zoom-in]');
    press('[data-viewer-stage]');
    expect(dialog()).not.toBeNull();
    press('[data-zoom-out]');
    press('[data-viewer-stage]');
    expect(dialog()).toBeNull();
    showPicture({ src: '/b', name: 'B' });
    dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(dialog()).toBeNull();
  });
});

describe('zoom: a double tap', () => {
  const setup = () => {
    document.body.innerHTML = '<div><img></div>';
    const stage = document.querySelector('div')!;
    measured(stage);
    const zoomer = createZoomer(() => stage, () => undefined);
    for (const type of ['pointerdown', 'pointerup', 'pointercancel'] as const) {
      stage.addEventListener(type, (e) => (type === 'pointerdown' ? zoomer.down(e as PointerEvent) : zoomer.up(e as PointerEvent)));
    }
    const img = stage.querySelector('img')!;
    const tap = (el: Element, end = 'pointerup') => { pointer(el, 'pointerdown', 200, 400); pointer(el, end, 200, 400); };
    return { stage, img, zoomer, tap };
  };

  it('MED-19: zooms to twice on the picture, and back with another', () => {
    const { img, zoomer, tap } = setup();
    tap(img);
    expect(zoomer.zoomed()).toBe(false);
    tap(img);
    expect(zoomer.percent()).toBe(200);
    tap(img);
    tap(img);
    expect(zoomer.percent()).toBe(100);
  });

  it('MED-19: is not two taps beside the picture, nor a swipe the browser took over', () => {
    const { stage, img, zoomer, tap } = setup();
    tap(stage);
    tap(stage);
    expect(zoomer.zoomed()).toBe(false);
    tap(img);
    tap(img, 'pointercancel');
    tap(img);
    expect(zoomer.zoomed()).toBe(false);
  });
});

