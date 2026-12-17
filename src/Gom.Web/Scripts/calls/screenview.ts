import { html, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { createZoomer, type Zoomer } from '../zoom.js';

/** Touch listeners that may keep the browser from scrolling must say so when they are added. */
const touchListeners = (zoomer: Zoomer) => ({
  start: { passive: true, handleEvent: (e: TouchEvent) => zoomer.touchStart(e) },
  move: { passive: false, handleEvent: (e: TouchEvent) => zoomer.touchMove(e) },
  end: { passive: true, handleEvent: (e: TouchEvent) => zoomer.touchEnd(e) },
});

/**
 * Their shared screen on the call's card (docs/voice-calls.md, 2e): the whole of it, unmirrored, looked at closer with two fingers
 * or the wheel. A template of its own, so a camera's picture never takes its element, or its zoom.
 */
export interface ScreenView {
  picture(stream: MediaStream): TemplateResult;
  /** After each draw: a picture that is new, or gone, leaves the zoom as shown. */
  settle(): void;
}

export function createScreenView(host: HTMLElement, reshape: (e: Event) => void): ScreenView {
  const zoomer = createZoomer(() => host.querySelector<HTMLElement>('.call-stage'), () => undefined);
  const touch = touchListeners(zoomer);
  const wheel = { passive: false, handleEvent: (e: WheelEvent) => zoomer.wheel(e) };
  let shown: Element | null = null;
  // A turned phone or a resized window: what was moved for the old size would sit wrong.
  addEventListener('resize', () => zoomer.reset());
  return {
    // The stage clips the picture once it is bigger than as shown, so it never covers the name or the buttons.
    picture: (stream) => html`<div class="call-stage"><video class="call-picture screen" autoplay playsinline .muted=${true} .srcObject=${live(stream)} @loadedmetadata=${reshape} @resize=${reshape}
      @wheel=${wheel} @pointerdown=${zoomer.down} @pointermove=${zoomer.move} @pointerup=${zoomer.up} @pointercancel=${zoomer.up}
      @touchstart=${touch.start} @touchmove=${touch.move} @touchend=${touch.end} @touchcancel=${touch.end}></video></div>`,
    settle() {
      const now = host.querySelector('.call-box .screen');
      if (now === shown) return;
      zoomer.reset();
      shown = now;
    },
  };
}
