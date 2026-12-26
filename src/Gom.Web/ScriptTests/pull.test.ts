import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PULL_READY, attachPull, canPullList, pulled } from '../Scripts/pull.js';

let area: HTMLElement;
let host: HTMLElement;
let reload: ReturnType<typeof vi.fn>;
let busy: boolean;
let newer: boolean;
let refresh: ReturnType<typeof vi.fn>;
/** Finishes the fetch a pull started. */
let fetched: () => void;
const settle = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
let allowed: boolean;
let pending: Array<() => void>;

/** A touch event at one point (jsdom has no Touch constructor: the list is set by hand). */
function touch(type: string, y: number, x = 100, target: EventTarget = area): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  const points = type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX: x, clientY: y }];
  Object.defineProperty(e, 'touches', { value: points });
  target.dispatchEvent(e);
  return e;
}

/** A finger put down at 100 and moved down by `by` pixels in small steps, then lifted. */
function drag(by: number, lift = true): void {
  touch('touchstart', 100);
  for (let moved = 10; moved <= by; moved += 10) touch('touchmove', 100 + moved);
  if (by % 10 !== 0) touch('touchmove', 100 + by);
  if (lift) touch('touchend', 0);
}

beforeEach(() => {
  document.body.innerHTML = '<div id="area"></div><div id="host"></div>';
  area = document.getElementById('area')!;
  host = document.getElementById('host')!;
  reload = vi.fn();
  busy = false;
  newer = false;
  refresh = vi.fn(() => new Promise<void>((done) => { fetched = done; }));
  allowed = true;
  pending = [];
  attachPull({ area, host, canStart: () => allowed, busy: () => busy, newer: async () => newer, refresh: refresh as never, reload: reload as never, later: (fn) => { pending.push(fn); } });
});

describe('how far a pull goes', () => {
  it('PLT-24: moves the circle half as far as the finger, never above its start', () => {
    expect(pulled(100, 240)).toBe(70);
    expect(pulled(100, 50)).toBe(0);
  });
});

describe('pulling the list down', () => {
  it('PLT-24: fetches the list again when let go far enough down (the finger moves twice the distance), without reloading', async () => {
    drag(PULL_READY * 2);
    await settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(host.querySelector('[data-pull]')?.getAttribute('data-state')).toBe('reloading');
    expect(host.querySelector('[data-pull]')?.textContent).toBe('');
    fetched();
    await settle();
    expect(host.querySelector('[data-pull]')).toBeNull();
  });

  it('PLT-24: reloads when a newer version exists', async () => {
    newer = true;
    drag(PULL_READY * 2);
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('PLT-24: a second pull keeps its circle when the first fetch ends', async () => {
    drag(PULL_READY * 2);
    const first = fetched;
    drag(PULL_READY, false);
    first();
    await settle();
    expect(host.querySelector('[data-pull]')?.getAttribute('data-state')).toBe('pulling');
  });

  it('PLT-24: does nothing when let go short of it, and the circle goes away', () => {
    drag(PULL_READY * 2 - 2, false);
    expect(host.querySelector('[data-pull]')?.getAttribute('data-ready')).toBe('false');
    touch('touchend', 0);
    expect(refresh).not.toHaveBeenCalled();
    expect(host.querySelector('[data-pull]')?.getAttribute('data-state')).toBe('back');
    pending.forEach((fn) => fn());
    expect(host.querySelector('[data-pull]')).toBeNull();
  });

  it('PLT-24: a new pull while the circle is gliding back is not taken away with it', () => {
    drag(PULL_READY);
    drag(PULL_READY, false);
    pending.forEach((fn) => fn());
    expect(host.querySelector('[data-pull]')?.getAttribute('data-state')).toBe('pulling');
  });

  it('PLT-24: shows it is far enough before the finger is lifted, with no words', () => {
    drag(PULL_READY * 2, false);
    expect(host.querySelector('[data-pull]')?.getAttribute('data-ready')).toBe('true');
    expect(host.textContent).toBe('');
  });

  it('PLT-24: the circle keeps coming down past that point, ever more slowly', () => {
    const at = (by: number): number => { drag(by, false); return Number.parseInt(host.querySelector<HTMLElement>('[data-pull]')!.style.getPropertyValue('--pull-y'), 10); };
    const [ready, further, far] = [at(PULL_READY * 2), at(PULL_READY * 3), at(PULL_READY * 4)];
    expect(further).toBeGreaterThan(ready);
    expect(far).toBeGreaterThan(further);
    expect(far - further).toBeLessThan(further - ready);
  });

  it('PLT-24: keeps the page from scrolling while pulling', () => {
    touch('touchstart', 100);
    expect(touch('touchmove', 140).defaultPrevented).toBe(true);
  });

  it('PLT-24: leaves a touch alone when it may not start here (a thread, a wide screen, a list scrolled down)', () => {
    allowed = false;
    touch('touchstart', 100);
    expect(touch('touchmove', 300).defaultPrevented).toBe(false);
    touch('touchend', 0);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('PLT-24: is scrolling, not pulling, when the finger first goes up, even if it comes back down', () => {
    touch('touchstart', 100);
    expect(touch('touchmove', 80).defaultPrevented).toBe(false);
    touch('touchmove', 400);
    touch('touchend', 0);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('PLT-24: is not a pull when the finger first goes sideways', () => {
    touch('touchstart', 100, 100);
    touch('touchmove', 110, 140);
    touch('touchmove', 400, 140);
    touch('touchend', 0);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('PLT-24: does not reload when the touch is cancelled', () => {
    drag(PULL_READY * 2, false);
    touch('touchcancel', 0);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('when a reload would lose something', () => {
  it('UX-7, PLT-24: with a newer version, says so instead of reloading, still fetches, and the line goes away', async () => {
    busy = true;
    newer = true;
    drag(PULL_READY * 2);
    fetched();
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-pull-refused]')?.textContent).toContain('Chưa tải lại');
    pending.forEach((fn) => fn());
    expect(host.querySelector('[data-pull-refused]')).toBeNull();
  });

  it('PLT-24: with no newer version, fetches and says nothing', async () => {
    busy = true;
    drag(PULL_READY * 2);
    fetched();
    await settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe('');
  });
});

describe('where a pull may start', () => {
  const page = (scrolled: number, threadShown: boolean): { root: HTMLElement; row: Element; shown: (el: Element) => boolean } => {
    document.body.innerHTML = `<div id="root"><section class="list-pane"><div class="items"><button class="item">A</button></div></section>
      <section class="thread-pane"><p class="in-thread">t</p></section></div>`;
    const root = document.getElementById('root')!;
    root.querySelector('.items')!.scrollTop = scrolled;
    return { root, row: root.querySelector('.item')!, shown: (el) => !el.classList.contains('thread-pane') || threadShown };
  };

  it('PLT-24: starts in the list at its top on a phone', () => {
    const { root, row, shown } = page(0, false);
    expect(canPullList(row, root, shown)).toBe(true);
  });

  it('PLT-24: not with the thread beside the list (a wide screen)', () => {
    const { root, row, shown } = page(0, true);
    expect(canPullList(row, root, shown)).toBe(false);
  });

  it('PLT-24: not in a thread', () => {
    const { root, shown } = page(0, false);
    expect(canPullList(root.querySelector('.in-thread'), root, shown)).toBe(false);
  });

  it('PLT-24: not when the list is scrolled down', () => {
    const { root, row, shown } = page(120, false);
    expect(canPullList(row, root, shown)).toBe(false);
  });
});
