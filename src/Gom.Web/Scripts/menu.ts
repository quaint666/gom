import { html, type TemplateResult } from 'lit-html';
import { html as staticHtml, unsafeStatic } from 'lit-html/static.js';
import { dismissMenu } from './motion.js';
import { say } from './say.js';

/**
 * A row's menu of actions, the one a conversation's "..." opens (`.menu` in Styles/30-thread.css): beside the button on a computer, a sheet from
 * the bottom on a phone. The chat list, the owner's page and Contacts all use it, so every "..." in Gom behaves alike.
 */

/**
 * A menu a held finger opened has its shade under that finger, and the click that ends the hold lands on the shade (seen in Chrome with
 * touch emulation): it would close the menu the moment the finger lifts. So a click on a shade while that finger is still down, or
 * within a moment of its lifting, is let be. Any later press on the shade is a real tap and closes the menu as usual.
 */
const END_OF_HOLD_MS = 400;
/** The short buzz under a finger as its held menu opens, where the device can. */
const HOLD_BUZZ_MS = 10;
let held = false;
let fingerDown = false;
let liftedAt = -Infinity;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') fingerDown = true; }, true);
  for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => { if (fingerDown) { fingerDown = false; liftedAt = performance.now(); } }, true);
}
export const openedByHold = (): void => {
  held = fingerDown;
  if (fingerDown) navigator.vibrate?.(HOLD_BUZZ_MS);
};
export const pressOnShade = (): void => { held = false; };
/** A page starting knows of no finger down and no hold to end. */
export const forgetHold = (): void => { held = false; fingerDown = false; };
/** True when this click is the one that ends the hold that opened the menu. */
export const endsHold = (): boolean => {
  const ends = held && (fingerDown || performance.now() - liftedAt < END_OF_HOLD_MS);
  if (!fingerDown) held = false;
  return ends;
};

/**
 * Where the keyboard focus goes when a menu opens, so Escape works: its first item for a mouse or a keyboard, the menu itself for a
 * finger (an item with a focus ring would look chosen on a sheet nobody has touched yet).
 */
export function focusMenu(menu: HTMLElement | null): void {
  if (menu === null) return;
  const finger = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  (finger ? menu : menu.querySelector<HTMLElement>('[role="menuitem"]') ?? menu).focus();
}

/** Where a menu opens for a click on a row's "...": under the button, its right edge at the button's (the menu is 236 px wide). */
export function menuPoint(e: MouseEvent): { x: number; y: number } {
  const r = (e.currentTarget as HTMLElement | null)?.getBoundingClientRect();
  return r === undefined ? { x: e.clientX, y: e.clientY } : { x: r.right - 236, y: r.bottom };
}

/**
 * Puts a drawn menu where it was asked for, moved up as far as it must to stay on the screen. Set through the style object: the
 * page's content security policy refuses a style attribute, but allows this.
 */
export function placeMenu(pop: HTMLElement | null, at: { x: number; y: number } | undefined): void {
  if (pop === null || at === undefined) return;
  const room = innerHeight - pop.offsetHeight - 8;
  pop.style.setProperty('--x', `${Math.round(at.x)}px`);
  pop.style.setProperty('--y', `${Math.round(Math.max(8, Math.min(at.y, room)))}px`);
}

/** One line of a menu: an icon and a word, marked with `data-<attr>` for tests and styles. */
export const menuItem = (attr: string, icon: TemplateResult, label: string, run: () => void, danger = false): TemplateResult =>
  staticHtml`<button class="mi ${danger ? 'danger' : ''}" type="button" role="menuitem" data-${unsafeStatic(attr)} @click=${run}>${icon}<span>${label}</span></button>`;

/** A whole menu with its shade: a tap outside, Escape or "Đóng" (shown on a phone) closes it. */
export const menuView = (label: string, items: TemplateResult[], close: () => void): TemplateResult => {
  /** Dismissed, it moves out first (motion.ts); a choice closes it at once. */
  const dismiss = (e: Event) => dismissMenu((e.currentTarget as Element).parentElement, close);
  return html`
  <div class="scrim" data-scrim @pointerdown=${pressOnShade} @click=${(e: Event) => { if (!endsHold()) dismiss(e); }}></div>
  <div class="menu" role="menu" tabindex="-1" aria-label=${label} data-row-actions @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') dismiss(e); }}>
    <div class="items-grid">${items}</div>
    <button class="btn secondary small close-menu" type="button" data-close-menu @click=${(e: Event) => dismissMenu((e.currentTarget as Element).closest('.menu')?.parentElement ?? null, close)}>${say.common.close}</button>
  </div>`;
};

/** The finger may drift this far (in pixels) and still count as holding still; further is a scroll. */
export const PRESS_SLOP_PX = 10;
