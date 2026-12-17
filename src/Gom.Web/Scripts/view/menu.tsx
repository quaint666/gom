import type { ComponentChildren, VNode } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { endsHold, focusMenu, menuPoint, openedByHold, placeMenu, pressOnShade } from '../menu.js';
import { dismissMenu } from '../motion.js';
import { say } from '../say.js';

/** One line of a menu: an icon and a word, marked with `data-<attr>` for tests and styles. */
export const MenuItem = (o: { attr: string; icon: VNode; label: string; run: () => void; danger?: boolean }) => {
  const mark = { [`data-${o.attr}`]: '' };
  return <button class={`mi ${o.danger ? 'danger' : ''}`} type="button" role="menuitem" {...mark} onClick={o.run}>{o.icon}<span>{o.label}</span></button>;
};

export interface MenuProps { label: string; at?: { x: number; y: number } | undefined; onClose: () => void; children: ComponentChildren }

/**
 * A row's menu with its shade (the one a "..." opens; `menu.ts` holds the parts shared with chat): beside the button on a computer, a
 * sheet on a phone. A tap outside, Escape or "Đóng" closes it, after it has moved out. When it is drawn it is put where it was asked
 * for and takes the focus, so Escape works.
 */
export function RowMenu(o: MenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { placeMenu(menu.current, o.at); focusMenu(menu.current); }, [o.at]);
  /** Dismissed, it moves out first (motion.ts); a choice closes it at once. */
  const dismiss = (scope: Element | null) => dismissMenu(scope, o.onClose);
  return (
    <>
      <div class="scrim" data-scrim="" onPointerDown={pressOnShade} onClick={(e) => { if (!endsHold()) dismiss(e.currentTarget.parentElement); }} />
      <div ref={menu} class="menu" role="menu" tabIndex={-1} aria-label={o.label} data-row-actions="" onKeyDown={(e) => { if (e.key === 'Escape') dismiss(e.currentTarget.parentElement); }}>
        <div class="items-grid">{o.children}</div>
        <button class="btn secondary small close-menu" type="button" data-close-menu="" onClick={(e) => dismiss(e.currentTarget.closest('.menu')?.parentElement ?? null)}>{say.common.close}</button>
      </div>
    </>
  );
}

/**
 * A finger held on a row for half a second opens its menu, and the browser's own long-press event (`contextmenu`) does too, at about the
 * same time: either may be missing on a given device, and the first wins. A finger that moves is scrolling.
 */
const HOLD_MS = 500;
const SLOP_PX = 10;

/** The handlers to put on a row so that a held finger or a right click opens its menu at the point asked for. */
export function useHold(open: (at: { x: number; y: number }) => void) {
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  const end = () => {
    if (hold.current === null) return;
    clearTimeout(hold.current.timer);
    hold.current = null;
  };
  useLayoutEffect(() => end, []);
  return {
    onContextMenu: (e: MouseEvent) => { e.preventDefault(); if (hold.current !== null) openedByHold(); open(menuPoint(e)); },
    onPointerDown: (e: PointerEvent) => {
      end();
      if (e.pointerType !== 'touch') return;
      hold.current = { timer: window.setTimeout(() => { hold.current = null; openedByHold(); open({ x: e.clientX, y: e.clientY }); }, HOLD_MS), x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e: PointerEvent) => { if (hold.current !== null && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > SLOP_PX) end(); },
    onPointerUp: end, onPointerCancel: end, onPointerLeave: end,
  };
}
