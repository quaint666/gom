import { render } from 'preact';
import { say } from './say.js';

/** How far the circle has to come down, in CSS pixels, before letting go reloads. */
export const PULL_READY = 70;
/** The circle moves half as far as the finger, so a pull feels held back, as in other apps. */
const RESISTANCE = 0.5;
/** How long the circle takes to glide back when let go too soon (20-shell.css). */
const BACK_MS = 200;
/** How long "not reloaded" stays on screen. */
const REFUSAL_MS = 4000;

/** How far the circle comes down for a finger that moved from `startY` to `y` (never above its start). */
export const pulled = (startY: number, y: number): number => Math.max(0, (y - startY) * RESISTANCE);

/** How low the circle is drawn: with the finger up to the trigger point, then ever more slowly instead of stopping dead. */
const dropped = (distance: number): number => (distance <= PULL_READY ? distance : PULL_READY + 40 * (1 - Math.exp((PULL_READY - distance) / 60)));

/**
 * Whether a touch on `target` may start a pull: inside the chat list, with the list alone on screen (a phone; on a wide screen the
 * thread is beside it) and already at its top. In a thread, pulling down at the top is how older messages come, so it never starts
 * there. `shown` says whether an element is laid out (the stylesheet decides which panes a width shows).
 */
export function canPullList(target: EventTarget | null, root: ParentNode, shown: (el: Element) => boolean): boolean {
  const pane = target instanceof Element ? target.closest('.list-pane') : null;
  if (pane === null) return false;
  const thread = root.querySelector('.thread-pane');
  if (thread !== null && shown(thread)) return false;
  return (pane.querySelector('.items')?.scrollTop ?? 0) <= 0;
}

export interface PullDeps {
  /** Where the touches are heard (the page's root). */
  area: HTMLElement;
  /** Where the circle and the "not reloaded" line are drawn. */
  host: HTMLElement;
  canStart(target: EventTarget | null): boolean;
  /** True while a reload would lose something: files waiting to be sent, a message being changed. */
  busy(): boolean;
  /** Whether a newer version of Gom exists: only then does a pull reload. */
  newer(): Promise<boolean>;
  /** Fetches the list again, in the page. */
  refresh(): Promise<void>;
  reload(): void;
  later(fn: () => void, ms: number): void;
}

/**
 * Pull down to refresh: a finger that drags the list down from its top brings a circle with it; let go once it is far enough
 * (`PULL_READY`) and the list is fetched again in the page, the circle spinning meanwhile. Only when a newer version exists does
 * the page reload, as "Tải lại" on the update bar does (typed words are kept); when that would lose something it says so and stays.
 * A finger that first moves up or sideways is scrolling, not pulling.
 */
export function attachPull(deps: PullDeps): void {
  let start: { x: number; y: number } | null = null;
  let decided = false;
  let distance = 0;
  let refusals = 0;
  let drawn = 0;

  const draw = (state: 'idle' | 'pulling' | 'back' | 'reloading' | 'refused'): void => {
    drawn++;
    const ready = state === 'reloading' || (state === 'pulling' && distance >= PULL_READY);
    render(state === 'idle' ? null : state === 'refused'
      ? <div class="toast" role="status" data-pull-refused=""><span>{say.chat.pullBusy}</span></div>
      : (
        <div class="pull" data-pull="" data-state={state} data-ready={ready ? 'true' : 'false'} aria-hidden="true">
          <span class="pull-dot">
            <svg viewBox="0 0 24 24"><circle class="pull-arc" cx="12" cy="12" r="8" pathLength="100" /><path class="pull-head" d="M20 15.6 16.4 11.4h7.2Z" /></svg>
          </span>
        </div>
      ), deps.host);
    // The page's policy allows no style attribute: how the circle looks goes through custom properties set from script, as the
    // row menu's position does.
    const pull = deps.host.querySelector<HTMLElement>('.pull');
    if (pull === null || state === 'reloading') { pull?.style.setProperty('--pull-y', `${PULL_READY}px`); pull?.style.setProperty('--pull-shown', '1'); pull?.style.setProperty('--pull-size', '1'); return; }
    const part = Math.min(distance / PULL_READY, 1);
    const back = state === 'back';
    const arc = Math.round(part * 78);   // of 100: never a full ring while pulling
    pull.style.setProperty('--pull-y', `${back ? 0 : Math.round(dropped(distance))}px`);
    pull.style.setProperty('--pull-shown', `${back ? 0 : Math.min(1, part * 1.6)}`);
    pull.style.setProperty('--pull-size', `${back ? 0.6 : 0.6 + 0.4 * part}`);
    pull.style.setProperty('--pull-turn', `${Math.round(distance * 2.6)}deg`);
    pull.style.setProperty('--pull-arc', `${arc}`);
    pull.style.setProperty('--pull-head-turn', `${Math.round(arc * 3.6 - 6)}deg`);
    pull.style.setProperty('--pull-head-shown', `${part}`);
  };

  const stop = (): void => { start = null; decided = false; distance = 0; };

  deps.area.addEventListener('touchstart', (e) => {
    stop();
    if (e.touches.length !== 1 || !deps.canStart(e.target)) return;
    const t = e.touches[0]!;
    start = { x: t.clientX, y: t.clientY };
  }, { passive: true });

  deps.area.addEventListener('touchmove', (e) => {
    if (start === null) return;
    const t = e.touches[0];
    if (e.touches.length !== 1 || t === undefined) { stop(); draw('idle'); return; }
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (!decided) {
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      // Up is scrolling the list, sideways is something else: leave both alone for the rest of this touch.
      if (dy <= 0 || Math.abs(dx) > dy) { stop(); return; }
      decided = true;
    }
    if (e.cancelable) e.preventDefault();
    distance = pulled(start.y, t.clientY);
    draw('pulling');
  }, { passive: false });

  const end = (cancelled: boolean): void => {
    if (start === null) return;
    const pulling = decided;
    const go = !cancelled && decided && distance >= PULL_READY;
    if (!go) {
      if (pulling) {
        draw('back');
        const mine = drawn;
        deps.later(() => { if (mine === drawn) draw('idle'); }, BACK_MS);
      }
      stop();
      return;
    }
    draw('reloading');
    stop();
    void release(drawn);
  };

  /** `mine` is the circle this pull drew: a later pull's circle is not taken away. */
  async function release(mine: number): Promise<void> {
    // Both at once: the list is there as soon as it can be, whatever the question about the version takes.
    const fetched = deps.refresh().catch(() => undefined);
    const newer = await deps.newer();
    if (newer && !deps.busy()) { deps.reload(); return; }
    await fetched;
    if (newer) {
      const refusal = ++refusals;
      draw('refused');
      deps.later(() => { if (refusal === refusals) draw('idle'); }, REFUSAL_MS);
    } else if (mine === drawn) draw('idle');
  }
  deps.area.addEventListener('touchend', () => end(false));
  deps.area.addEventListener('touchcancel', () => end(true));
}
