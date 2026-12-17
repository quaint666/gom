import type { VNode } from 'preact';
import { createZoomer } from '../zoom.js';


/**
 * Their shared screen on the call's card (docs/voice-calls.md, 2e): the whole of it, unmirrored, looked at closer with two fingers
 * or the wheel. A box of its own, so a camera's picture never takes its element, or its zoom.
 */
export interface ScreenView {
  picture(stream: MediaStream): VNode;
  /** After each draw: a picture that is new, or gone, leaves the zoom as shown. */
  settle(): void;
}

/**
 * Gives a player its stream, muted (the sound has a player of its own), when the one it has is another: a player given its stream
 * again starts over, which flickers. A ref, so the element itself is compared, not what was drawn last.
 */
export const playing = (stream: MediaStream) => (video: HTMLVideoElement | null): void => {
  if (video === null) return;
  video.muted = true;
  if (video.srcObject !== stream) video.srcObject = stream;
};

export function createScreenView(host: HTMLElement, reshape: (e: Event) => void): ScreenView {
  const zoomer = createZoomer(() => host.querySelector<HTMLElement>('.call-stage'), () => undefined);
  let shown: Element | null = null;
  // A turned phone or a resized window: what was moved for the old size would sit wrong.
  addEventListener('resize', () => zoomer.reset());
  return {
    // The stage clips the picture once it is bigger than as shown, so it never covers the name or the buttons.
    picture: (stream) => (
      <div key="stage" class="call-stage"><video class="call-picture screen" autoplay playsinline ref={playing(stream)} onLoadedMetadata={reshape} onResize={reshape}
        onWheel={zoomer.wheel} onPointerDown={zoomer.down} onPointerMove={zoomer.move} onPointerUp={zoomer.up} onPointerCancel={zoomer.up}
        onTouchStart={zoomer.touchStart} onTouchMove={zoomer.touchMove} onTouchEnd={zoomer.touchEnd} onTouchCancel={zoomer.touchEnd} /></div>
    ),
    settle() {
      const now = host.querySelector('.call-box .screen');
      if (now === shown) return;
      zoomer.reset();
      shown = now;
    },
  };
}
