import { html, nothing, render, type TemplateResult } from 'lit-html';
import * as icons from './icons.js';
import { say } from './say.js';

/**
 * Looking closer at a picture: bigger with the buttons, the wheel, two fingers or + and -, and dragged about once it is bigger than
 * as shown. Used by the chat's picture viewer, and by the viewer of one picture on its own (showPicture).
 */

export const ZOOM_MAX = 4;
const STEP = 0.5;
const WHEEL = 0.0015;
/** A press that moved this far was a drag, not a click. */
const DRAG = 4;
/** Two taps this close in time and place are a double tap, which zooms to TAP_ZOOM and back. */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_SLOP = 30;
const TAP_ZOOM = 2;

/** How much bigger than as shown, and how far moved from there. */
export interface Zoom { zoom: number; x: number; y: number }
/** The stage's size, and where the picture lies on it as shown (not zoomed). */
export interface Box { stageWidth: number; stageHeight: number; left: number; top: number; width: number; height: number }

const NONE: Zoom = { zoom: 1, x: 0, y: 0 };
const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));
const round = (n: number): number => Math.round(n * 100) / 100 + 0;   // + 0: never "-0"

/** One direction: a picture larger than the stage shows no gap at either edge; a smaller one moves towards the middle as it grows. */
function held(move: number, zoom: number, stage: number, start: number, length: number): number {
  const centre = start + length / 2, grown = length * zoom;
  if (grown > stage) return clamp(move, stage - centre - grown / 2, grown / 2 - centre);
  return stage > length ? (stage / 2 - centre) * Math.max(0, (grown - length) / (stage - length)) : 0;
}

export function clampZoom(v: Zoom, b: Box): Zoom {
  const zoom = clamp(v.zoom, 1, ZOOM_MAX);
  if (zoom === 1) return { ...NONE };
  return { zoom, x: round(held(v.x, zoom, b.stageWidth, b.left, b.width)), y: round(held(v.y, zoom, b.stageHeight, b.top, b.height)) };
}

/** Bigger or smaller so that what is under `at` (a place on the stage) stays there. */
export function zoomAt(v: Zoom, zoom: number, at: { x: number; y: number }, b: Box): Zoom {
  const z = clamp(zoom, 1, ZOOM_MAX);
  const about = (p: number, centre: number, move: number) => p - centre - (p - centre - move) * z / v.zoom;
  return clampZoom({ zoom: z, x: about(at.x, b.left + b.width / 2, v.x), y: about(at.y, b.top + b.height / 2, v.y) }, b);
}

interface Touches { touches: ArrayLike<{ clientX: number; clientY: number }>; preventDefault(): void }

export interface Zoomer {
  zoomed(): boolean;
  percent(): number;
  by(step: number): void;
  /** Back to as shown, before another picture takes this one's place. */
  reset(): void;
  /** Whether the last press moved the picture: its click is then not a click. */
  dragged(): boolean;
  wheel(e: WheelEvent): void;
  down(e: PointerEvent): void;
  move(e: PointerEvent): void;
  up(e: PointerEvent): void;
  touchStart(e: Touches): void;
  touchMove(e: Touches): void;
  touchEnd(e: Touches): void;
  key(e: KeyboardEvent): void;
}

/**
 * The zoom of the picture on a stage (the element, positioned, that holds it), if there is one. The picture is moved through its style
 * object (the page's content security policy refuses a style attribute); `changed` is told when the size changes, not on a drag.
 */
export function createZoomer(stage: () => HTMLElement | null, changed: () => void): Zoomer {
  let view: Zoom = { ...NONE };
  /** The picture the view belongs to. */
  let moved: HTMLElement | null = null;
  const pointers = new Set<number>();
  let drag: { x: number; y: number; from: Zoom } | null = null;
  let travelled = false;
  /** Where the press now on began, and the tap before it, on the picture. */
  let pressed: { x: number; y: number } | null = null;
  let tapped: { at: number; x: number; y: number } | null = null;
  let pinch: { apart: number; x: number; y: number; from: Zoom } | null = null;

  // A picture, or a shared screen on a call's card. Other videos (the viewer's) keep their own gestures.
  const picture = (): HTMLElement | null => stage()?.querySelector<HTMLElement>('img, video.screen') ?? null;
  const box = (): Box | null => {
    const s = stage(), p = picture();
    return s === null || p === null ? null : { stageWidth: s.clientWidth, stageHeight: s.clientHeight, left: p.offsetLeft, top: p.offsetTop, width: p.offsetWidth, height: p.offsetHeight };
  };
  const place = (el: HTMLElement) => { el.style.transform = view.zoom === 1 ? '' : `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`; };
  const set = (next: Zoom) => {
    const p = picture();
    if (p === null) return;
    const was = view.zoom;
    view = next; moved = p;
    place(p);
    if (view.zoom !== was) changed();
  };
  const middle = (b: Box) => ({ x: b.stageWidth / 2, y: b.stageHeight / 2 });
  const to = (zoom: number, at?: { x: number; y: number }) => { const b = box(); if (b !== null) set(zoomAt(view, zoom, at ?? middle(b), b)); };
  const onStage = (clientX: number, clientY: number) => { const r = stage()?.getBoundingClientRect(); return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) }; };
  const between = (e: Touches) => {
    const a = e.touches[0]!, b = e.touches[1]!;
    return { apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), ...onStage((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2) };
  };
  const reset = () => {
    view = { ...NONE }; drag = null; pinch = null; pressed = null; tapped = null; pointers.clear();
    if (moved !== null) place(moved);
    moved = null;
  };

  return {
    zoomed: () => view.zoom > 1,
    percent: () => Math.round(view.zoom * 100),
    by: (step) => to(view.zoom + step),
    reset,
    dragged: () => travelled,
    wheel(e) {
      if (picture() === null) return;
      // Unzoomed, a sideways swipe on a trackpad is for the strip of pictures.
      if (view.zoom === 1 && !e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      to(view.zoom * Math.exp(-e.deltaY * WHEEL), onStage(e.clientX, e.clientY));
    },
    down(e) {
      pointers.add(e.pointerId);
      travelled = false;
      pressed = pointers.size === 1 && e.button === 0 && e.target === picture() ? { x: e.clientX, y: e.clientY } : null;
      drag = view.zoom > 1 && pointers.size === 1 && e.button === 0 ? { x: e.clientX, y: e.clientY, from: view } : null;
      if (drag !== null) (e.currentTarget as Element | null)?.setPointerCapture?.(e.pointerId);
    },
    move(e) {
      const b = box();
      if (drag === null || pinch !== null || b === null || !pointers.has(e.pointerId)) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > DRAG) travelled = true;
      set(clampZoom({ zoom: drag.from.zoom, x: drag.from.x + dx, y: drag.from.y + dy }, b));
    },
    up(e) {
      pointers.delete(e.pointerId);
      drag = null;
      const from = pressed;
      pressed = null;
      // A press the browser took over (a swipe to the next picture) ends as cancelled, and is no tap.
      if (from === null || e.type !== 'pointerup' || pinch !== null || Math.hypot(e.clientX - from.x, e.clientY - from.y) > DRAG) { tapped = null; return; }
      if (tapped !== null && e.timeStamp - tapped.at <= DOUBLE_TAP_MS && Math.hypot(e.clientX - tapped.x, e.clientY - tapped.y) <= DOUBLE_TAP_SLOP) {
        tapped = null;
        to(view.zoom > 1 ? 1 : TAP_ZOOM, onStage(e.clientX, e.clientY));
      } else tapped = { at: e.timeStamp, x: e.clientX, y: e.clientY };
    },
    touchStart(e) { if (e.touches.length === 2 && picture() !== null) { pinch = { ...between(e), from: view }; drag = null; } },
    touchMove(e) {
      const b = box();
      if (pinch === null || e.touches.length !== 2 || b === null || pinch.apart === 0) return;
      e.preventDefault();
      const now = between(e);
      const grown = zoomAt(pinch.from, pinch.from.zoom * now.apart / pinch.apart, pinch, b);
      set(clampZoom({ zoom: grown.zoom, x: grown.x + now.x - pinch.x, y: grown.y + now.y - pinch.y }, b));
      travelled = true;
    },
    // One finger left over from a pinch does not drag: its press began as part of the pinch.
    touchEnd(e) { if (e.touches.length < 2) pinch = null; },
    key(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '+' || e.key === '=') to(view.zoom + STEP);
      else if (e.key === '-') to(view.zoom - STEP);
      else if (e.key === '0') to(1);
      else return;
      e.preventDefault();
    },
  };
}

/** Smaller, how big in percent, bigger. */
export const zoomControls = (zoomer: Zoomer): TemplateResult => html`
  <div class="vzoom" role="group" aria-label=${say.crop.zoom}>
    <button class="ib" type="button" data-zoom-out aria-label=${say.chat.zoomOut} ?disabled=${!zoomer.zoomed()} @click=${() => zoomer.by(-STEP)}>${icons.minus()}</button>
    <span data-zoom-level aria-live="polite">${zoomer.percent()}%</span>
    <button class="ib" type="button" data-zoom-in aria-label=${say.chat.zoomIn} ?disabled=${zoomer.percent() >= ZOOM_MAX * 100} @click=${() => zoomer.by(STEP)}>${icons.plus()}</button>
  </div>`;

/** Touch listeners that may keep the browser from scrolling must say so when they are added. */
export const touchListeners = (zoomer: Zoomer) => ({
  start: { passive: true, handleEvent: (e: TouchEvent) => zoomer.touchStart(e) },
  move: { passive: false, handleEvent: (e: TouchEvent) => zoomer.touchMove(e) },
  end: { passive: true, handleEvent: (e: TouchEvent) => zoomer.touchEnd(e) },
});

let open = false;

/** One picture on its own, over everything (a profile picture, a cover, a group's picture): to look closer, and to save. */
export function showPicture(shown: { src: string; name: string }): void {
  if (open) return;
  open = true;
  const host = document.createElement('div');
  document.body.append(host);
  const stage = () => host.querySelector<HTMLElement>('[data-viewer-stage]');
  const zoomer = createZoomer(stage, () => draw());
  const touch = touchListeners(zoomer);
  const wheel = { passive: false, handleEvent: (e: WheelEvent) => zoomer.wheel(e) };
  const resized = () => { zoomer.reset(); draw(); };
  const close = () => {
    if (!open) return;
    open = false;
    window.removeEventListener('popstate', close);
    window.removeEventListener('resize', resized);
    host.querySelector('dialog')?.close?.();
    render(nothing, host);
    host.remove();
  };
  window.addEventListener('popstate', close);
  window.addEventListener('resize', resized);
  const draw = () => {
    if (!open) return;
    render(html`
      <dialog class="viewer" aria-label=${say.chat.viewer} data-picture-viewer data-own-pop
        @cancel=${(e: Event) => { e.preventDefault(); close(); }} @close=${close}
        @keydown=${(e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(); } else zoomer.key(e); }}>
        <div class="viewer-bar">
          <span class="vname">${shown.name}</span>
          <a class="ib" href=${shown.src} download=${shown.name} aria-label=${say.chat.save} data-viewer-download>${icons.download()}</a>
          <button class="ib" type="button" data-viewer-close aria-label=${say.common.close} @click=${close}>${icons.close()}</button>
        </div>
        <div class="vstage ${zoomer.zoomed() ? 'zoomed' : ''}" data-viewer-stage
          @wheel=${wheel} @pointerdown=${zoomer.down} @pointermove=${zoomer.move} @pointerup=${zoomer.up} @pointercancel=${zoomer.up}
          @touchstart=${touch.start} @touchmove=${touch.move} @touchend=${touch.end} @touchcancel=${touch.end}
          @click=${(e: MouseEvent) => { if (e.target === e.currentTarget && !zoomer.zoomed() && !zoomer.dragged()) close(); }}>
          <img class="vimg" src=${shown.src} alt=${shown.name} draggable="false" decoding="async">
        </div>
        ${zoomControls(zoomer)}
      </dialog>`, host);
  };
  draw();
  const dialog = host.querySelector('dialog')!;
  if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
}
