import { html, nothing, render } from 'lit-html';
import * as icons from './icons.js';
import { limits } from './limits.js';
import { say } from './say.js';

/**
 * Choosing the part of a photo to use as a profile or group picture (a square, under a round window) or as a cover (a wide strip): the
 * photo is dragged and made bigger under the window, and the server is told which part that was (it cuts the original, so the picture is
 * compressed only once). A moving profile or group picture is shown as it is: it is kept as sent. A cover cannot move.
 */

/** The part to keep: its left and top as parts of the upright picture's width and height, its size as a part of the largest that fits. */
export interface Crop { x: number; y: number; size: number }
/** How the photo lies under the window: how much bigger than "the shorter side fills it", and how far its middle is from the window's. */
export interface View { zoom: number; dx: number; dy: number }
/** The photo's pixels (upright, as the browser shows it), the width of the window in screen pixels, and its width over its height. */
export interface Shape { width: number; height: number; window: number; ratio?: number }

export const MAX_ZOOM = 4;
/** The window's side where the page cannot be measured yet. */
const WINDOW = 280;
const KEY_STEP = 10;
const WHEEL = 0.0015;

const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));
const ratioOf = (s: Shape): number => s.ratio ?? 1;
/** Screen pixels to a pixel of the photo: at no zoom, the window holds the largest part of its shape. */
const scaleOf = (s: Shape, zoom: number): number => s.window / Math.min(s.width, s.height * ratioOf(s)) * zoom;

/** The view held so the window never shows past the photo's edge. */
export function clampView(v: View, s: Shape): View {
  const zoom = clamp(v.zoom, 1, MAX_ZOOM);
  const k = scaleOf(s, zoom);
  const mx = Math.max(0, (s.width * k - s.window) / 2), my = Math.max(0, (s.height * k - s.window / ratioOf(s)) / 2);
  return { zoom, dx: clamp(v.dx, -mx, mx), dy: clamp(v.dy, -my, my) };
}

/** Bigger or smaller about the window's middle. */
export function zoomTo(v: View, zoom: number, s: Shape): View {
  const z = clamp(zoom, 1, MAX_ZOOM);
  return clampView({ zoom: z, dx: v.dx * z / v.zoom, dy: v.dy * z / v.zoom }, s);
}

/** What the window shows. Rounded, and kept from falling a hair below zero, which the server would refuse. */
export function cropOf(v: View, s: Shape): Crop {
  const k = scaleOf(s, v.zoom), wide = s.window / k, tall = wide / ratioOf(s);
  const part = (n: number) => clamp(Math.round(n * 1e6) / 1e6, 0, 1);
  return { x: part(((s.width - wide) / 2 - v.dx / k) / s.width), y: part(((s.height - tall) / 2 - v.dy / k) / s.height), size: part(1 / v.zoom) };
}

/** From a file's first bytes, one character each: any GIF, or a WebP that says it has frames. */
export const isMoving = (head: string): boolean =>
  head.startsWith('GIF8') || (head.startsWith('RIFF') && head.slice(8, 16) === 'WEBPVP8X' && (head.charCodeAt(20) & 0x02) !== 0);

const headOf = (dataUrl: string): string => {
  try { return atob(dataUrl.slice(dataUrl.indexOf(',') + 1).slice(0, 32)); } catch { return ''; }
};

const read = (file: File): Promise<string | null> => new Promise((resolve) => {
  const reader = new FileReader();
  reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
  reader.onerror = () => resolve(null);
  reader.readAsDataURL(file);
});

let open = false;

/**
 * Shows the dialog for a chosen file. Null when it is given up; else what to send along with the file: the part chosen, or nothing (the
 * server then takes the middle: a moving picture, or a photo this browser could not show).
 */
export async function chooseCrop(file: File, kind: 'picture' | 'cover' = 'picture'): Promise<{ crop?: Crop } | null> {
  if (open) return null;
  open = true;
  const url = await read(file);
  const moving = url !== null && isMoving(headOf(url));
  const cover = kind === 'cover';
  const ratio = cover ? limits().coverWidth / limits().coverHeight : 1;
  const refused = url === null ? say.errors.invalidImage : cover && moving ? say.errors.animatedCover : null;
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.append(host);
    let view: View = { zoom: 1, dx: 0, dy: 0 };
    let size: { width: number; height: number } | null = null;
    const fingers = new Map<number, { x: number; y: number }>();
    const ring = () => host.querySelector<HTMLElement>('[data-crop-ring]');
    const shape = (): Shape | null => size === null ? null : { ...size, window: ring()?.clientWidth || WINDOW, ratio };

    /** Through the style object: the page's content security policy refuses a style attribute. */
    const place = () => {
      const frame = ring();
      if (frame !== null) frame.style.aspectRatio = String(ratio);
      const s = shape(), img = host.querySelector<HTMLImageElement>('[data-crop-image]');
      if (s === null || img === null || moving) return;
      const k = scaleOf(s, view.zoom);
      img.style.width = `${s.width * k}px`;
      img.style.height = `${s.height * k}px`;
      img.style.transform = `translate(calc(-50% + ${view.dx}px), calc(-50% + ${view.dy}px))`;
    };
    const set = (next: (v: View, s: Shape) => View) => {
      const s = shape();
      if (s === null || moving) return;
      view = next(view, s);
      draw();
    };
    const drag = (dx: number, dy: number) => set((v, s) => clampView({ ...v, dx: v.dx + dx, dy: v.dy + dy }, s));

    const move = (e: PointerEvent) => {
      const was = fingers.get(e.pointerId);
      if (was === undefined) return;
      const now = { x: e.clientX, y: e.clientY };
      const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
      fingers.set(e.pointerId, now);
      if (other === undefined) { drag(now.x - was.x, now.y - was.y); return; }
      const before = Math.hypot(was.x - other.x, was.y - other.y), after = Math.hypot(now.x - other.x, now.y - other.y);
      if (before > 0) set((v, s) => zoomTo(v, v.zoom * after / before, s));
    };
    const lift = (e: PointerEvent) => { fingers.delete(e.pointerId); };
    const wheel = { passive: false, handleEvent: (e: WheelEvent) => { e.preventDefault(); set((v, s) => zoomTo(v, v.zoom * Math.exp(-e.deltaY * WHEEL), s)); } };
    const keys = (e: KeyboardEvent) => {
      const by: Record<string, [number, number]> = { ArrowLeft: [-KEY_STEP, 0], ArrowRight: [KEY_STEP, 0], ArrowUp: [0, -KEY_STEP], ArrowDown: [0, KEY_STEP] };
      const step = by[e.key];
      if (step !== undefined) { e.preventDefault(); drag(...step); }
    };

    let done = false;
    const finish = (result: { crop?: Crop } | null) => {
      if (done) return;
      done = true;
      open = false;
      window.removeEventListener('popstate', back);
      host.querySelector('dialog')?.close?.();
      render(nothing, host);
      host.remove();
      resolve(result);
    };
    const back = () => finish(null);
    window.addEventListener('popstate', back);
    const save = () => { const s = shape(); finish(s === null || moving ? {} : { crop: cropOf(view, s) }); };

    const draw = () => {
      render(html`
        <dialog class="pcard crop ${cover ? 'wide' : ''}" aria-labelledby="crop-title" data-crop data-own-pop
          @cancel=${(e: Event) => { e.preventDefault(); finish(null); }} @close=${() => finish(null)}
          @keydown=${(e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); finish(null); } }}>
          <div class="pcard-head"><h2 id="crop-title">${cover ? say.crop.coverTitle : say.crop.title}</h2><button class="ib" type="button" data-crop-close aria-label=${say.common.close} @click=${() => finish(null)}>${icons.close()}</button></div>
          ${refused !== null ? html`<p class="hint" role="alert">${refused}</p>` : html`
            <div class="crop-stage ${moving ? 'still' : ''}" tabindex=${moving ? nothing : '0'} aria-label=${moving ? nothing : say.crop.hint}
              @pointerdown=${(e: PointerEvent) => { fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); (e.currentTarget as Element).setPointerCapture?.(e.pointerId); }}
              @pointermove=${move} @pointerup=${lift} @pointercancel=${lift} @wheel=${wheel} @keydown=${keys}>
              <img data-crop-image src=${url!} alt=${say.settings.picturePreview} draggable="false"
                @load=${(e: Event) => { const img = e.target as HTMLImageElement; if (img.naturalWidth > 0) { size = { width: img.naturalWidth, height: img.naturalHeight }; draw(); } }}>
              <span class="crop-ring" data-crop-ring aria-hidden="true"></span>
            </div>`}
          ${refused !== null ? nothing : html`<p class="hint">${moving ? say.crop.moving : say.crop.hint}</p>`}
          ${moving || refused !== null ? nothing : html`<label class="crop-zoom"><span class="sr-only">${say.crop.zoom}</span>
            <input type="range" data-crop-zoom min="1" max=${MAX_ZOOM} step="0.01" .value=${String(view.zoom)} @input=${(e: Event) => { const z = Number((e.target as HTMLInputElement).value); set((v, s) => zoomTo(v, z, s)); }}></label>`}
          <div class="pcard-actions">
            <button class="btn secondary small" type="button" data-crop-cancel @click=${() => finish(null)}>${say.common.cancel}</button>
            <button class="btn small" type="button" data-crop-save ?disabled=${refused !== null} @click=${save}>${say.settings.savePicture}</button>
          </div>
        </dialog>`, host);
      place();
    };
    draw();
    const dialog = host.querySelector('dialog')!;
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  });
}
