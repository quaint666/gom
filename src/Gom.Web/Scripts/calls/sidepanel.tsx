import type { VNode } from 'preact';
import * as icons from '../view/icons.js';
import { say } from '../say.js';

/**
 * The call on a phone held sideways while their screen is shown (docs/voice-calls.md, 2f): the screen at full height, and a panel
 * beside it that always shows. A template of its own: what each button does stays with the call (`call.tsx`).
 */
export interface SideView {
  name: string;
  /** The line under the name, and whether it says the connection is down. */
  status: string;
  down: boolean;
  /** Their screen (`screenview.tsx`). */
  screen: VNode;
  /** Their camera, or their avatar while it is off. */
  face: VNode;
  /** Your camera while it is on. */
  me: VNode | null;
  /** Front or back; null where there is nothing to switch. */
  flip: (() => void) | null;
  camera: { on: boolean; off: boolean; press(): void } | null;
  muted: boolean;
  mute(): void;
  turn: (() => void) | null;
  /** The line that needs saying, laid over the bottom of the screen. */
  note: VNode | null;
  minimise(): void;
  hang(): void;
}

const key = (name: string, icon: VNode, label: string, onClick: () => void, extra: { pressed?: boolean; off?: boolean } = {}) => (
  <button class="side-key" type="button" data-call={name} aria-pressed={extra.pressed === undefined ? undefined : extra.pressed ? 'true' : 'false'}
    aria-disabled={extra.off === true ? 'true' : undefined} onClick={onClick}><span class="side-key-i">{icon}</span><span>{label}</span></button>
);

export function sidePanel(v: SideView): VNode {
  const camera = v.camera;
  return (
    <div key="side" class="call-box side">
      {v.screen}
      {v.note === null ? null : <div class="side-note">{v.note}</div>}
      <aside class="side-panel" data-call-side="">
        <div class="side-head">
          <button class="side-min" type="button" data-call="minimise" aria-label={say.calls.minimise} onClick={v.minimise}>{icons.chevronDown()}</button>
          <div><h2>{v.name}</h2><p class={v.down ? 'side-state warn' : 'side-state'} role="status" data-call-state="">{v.status}</p></div>
        </div>
        <div class="side-face">{v.face}
          {v.flip === null ? null : <button class="side-flip" type="button" data-call="flip" aria-label={say.calls.flipCamera} title={say.calls.flipCamera} onClick={v.flip}>{icons.flipCamera()}</button>}
          {v.me}</div>
        <div class="side-keys">
          {camera === null ? null : key('camera', camera.on ? icons.videoCam() : icons.videoCamOff(), say.calls.camera, camera.press,
            camera.off ? { off: true } : { pressed: camera.on })}
          {key('mute', v.muted ? icons.micOff() : icons.mic(), say.calls.mute, v.mute, { pressed: v.muted })}
          {v.turn === null ? null : key('turn', icons.turn(), say.calls.turnUp, v.turn)}
        </div>
        <button class="side-end" type="button" data-call="hang" data-call-first="" onClick={v.hang}>{icons.call()}<span>{say.calls.end}</span></button>
      </aside>
    </div>
  );
}
