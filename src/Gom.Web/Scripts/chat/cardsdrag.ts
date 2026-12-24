/**
 * Dragging a pinned card to a new place (Home): a mouse takes hold of it and moves; a finger holds still for a moment (the card lifts), then moves.
 * A finger held longer without moving opens the card's menu instead (listmenu.tsx); a finger that moves at once is scrolling the list. The menu's
 * "earlier" and "later" stay for the keyboard. Dropping on another card puts the dragged one in that card's place.
 */
const SLOP_PX = 6;
const LIFT_MS = 250;

export interface CardsDragOptions {
  /** The pinned conversations' ids, in the order the cards show. */
  ids(): string[];
  /** Saves the new order (the server, then the list again). */
  order(ids: string[]): Promise<void>;
  /** The card's own press (its menu on a long hold) must stop once a drag has begun. */
  cancelPress(): void;
  /** The page's timers (the tests hand over their own). */
  timer: { set(fn: () => void, ms: number): number; clear(id: number): void };
}

export interface CardsDrag {
  down(e: PointerEvent): void;
  move(e: PointerEvent): void;
  up(e: PointerEvent): void;
  cancel(): void;
  /** A drop is not a tap: the click that follows it must not open the chat. */
  click(e: MouseEvent): void;
}

interface Hold { id: string; cell: HTMLElement; list: HTMLElement; x: number; y: number; pointerId: number; touch: boolean; lifted: boolean; dragging: boolean; timer: number; target: HTMLElement | null }

export function cardsDrag(o: CardsDragOptions): CardsDrag {
  let hold: Hold | null = null;
  let swallow = false;
  const stopScroll = (e: TouchEvent): void => { if (e.cancelable) e.preventDefault(); };

  const idOf = (cell: Element): string => cell.querySelector<HTMLElement>('[data-chat]')?.dataset.chat ?? '';

  function clean(): void {
    if (hold === null) return;
    o.timer.clear(hold.timer);
    document.removeEventListener('touchmove', stopScroll);
    hold.cell.classList.remove('lifted', 'dragging');
    hold.cell.style.removeProperty('translate');
    hold.target?.classList.remove('drop');
    try { hold.list.releasePointerCapture(hold.pointerId); } catch { /* it was not held */ }
    hold = null;
  }

  function over(h: Hold, x: number, y: number): HTMLElement | null {
    for (const cell of h.list.querySelectorAll<HTMLElement>('.hcard-cell')) {
      if (cell === h.cell) continue;
      const r = cell.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return cell;
    }
    return null;
  }

  return {
    down(e) {
      clean();
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const cell = (e.target as Element | null)?.closest<HTMLElement>('.hcard-cell');
      const list = cell?.parentElement;
      if (!cell || !list || o.ids().length < 2 || (e.target as Element).closest('.row-more')) return;
      const touch = e.pointerType === 'touch';
      const h: Hold = { id: idOf(cell), cell, list, x: e.clientX, y: e.clientY, pointerId: e.pointerId, touch, lifted: false, dragging: false, timer: 0, target: null };
      if (touch) h.timer = o.timer.set(() => { h.lifted = true; cell.classList.add('lifted'); document.addEventListener('touchmove', stopScroll, { passive: false }); }, LIFT_MS);
      hold = h;
    },
    move(e) {
      const h = hold;
      if (h === null) return;
      const dx = e.clientX - h.x;
      const dy = e.clientY - h.y;
      if (!h.dragging) {
        if (Math.hypot(dx, dy) <= SLOP_PX) return;
        if (h.touch && !h.lifted) { clean(); return; }   // moved before the card lifted: the list is being scrolled
        h.dragging = true;
        o.cancelPress();
        try { h.list.setPointerCapture(h.pointerId); } catch { /* a synthetic event has no pointer to hold */ }
        h.cell.classList.add('lifted', 'dragging');
      }
      h.cell.style.setProperty('translate', `${dx}px ${dy}px`);
      const target = over(h, e.clientX, e.clientY);
      if (target !== h.target) { h.target?.classList.remove('drop'); target?.classList.add('drop'); h.target = target; }
    },
    up() {
      const h = hold;
      if (h === null) return;
      const dropped = h.dragging;
      const target = h.target === null ? '' : idOf(h.target);
      const id = h.id;
      clean();
      if (!dropped) return;
      swallow = true;
      o.timer.set(() => { swallow = false; }, 0);
      const ids = o.ids();
      const to = ids.indexOf(target);
      if (to < 0 || target === id) return;
      const next = ids.filter((x) => x !== id);
      next.splice(to, 0, id);
      void o.order(next);
    },
    cancel() { clean(); },
    click(e) { if (swallow) { e.preventDefault(); e.stopPropagation(); swallow = false; } },
  };
}
