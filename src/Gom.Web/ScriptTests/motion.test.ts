import { afterEach, describe, expect, it, vi } from 'vitest';
import { dismissDialog, dismissMenu, leave, leaveInfo, leaveSheet, slideThread } from '../Scripts/motion.js';

/** An element that animates the way a browser would: `finish()` ends the last animation started on it. */
function animated() {
  const el = document.createElement('div');
  const runs: Array<{ frames: Keyframe[]; ms: number; cancel: ReturnType<typeof vi.fn>; end: () => void }> = [];
  (el as unknown as { animate: unknown }).animate = (frames: Keyframe[], o: KeyframeAnimationOptions) => {
    let end!: () => void;
    const finished = new Promise<void>((resolve) => { end = resolve; });
    const run = { frames, ms: Number(o.duration), cancel: vi.fn(), end };
    runs.push(run);
    return { finished, cancel: run.cancel };
  };
  return { el, runs, finish: async () => { runs[runs.length - 1]!.end(); await Promise.resolve(); await Promise.resolve(); } };
}

/** matchMedia answering yes to the queries given. */
const media = (...yes: string[]) => vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: yes.includes(q), media: q } as MediaQueryList));
afterEach(() => { vi.restoreAllMocks(); });

describe('moving out', () => {
  it('UX-5: runs what comes next only once the animation has ended, then lets the animation go', async () => {
    media();
    const a = animated();
    const done = vi.fn();
    leave(a.el, [{ opacity: 1 }, { opacity: 0 }], 200, done);
    expect(done).not.toHaveBeenCalled();
    expect(a.runs[0]!.ms).toBe(200);
    await a.finish();
    expect(done).toHaveBeenCalledTimes(1);
    expect(a.runs[0]!.cancel).toHaveBeenCalled();   // a kept element is not left where the animation ended
  });

  it('UX-5: goes at once when the device asks for less motion, or the browser cannot animate', () => {
    media('(prefers-reduced-motion: reduce)');
    const a = animated();
    const done = vi.fn();
    leave(a.el, [], 200, done);
    expect(done).toHaveBeenCalledTimes(1);
    expect(a.runs).toHaveLength(0);
    vi.restoreAllMocks(); media();
    const plain = vi.fn();
    leave(document.createElement('div'), [], 200, plain);
    expect(plain).toHaveBeenCalledTimes(1);
  });

  it('UX-5: slides a dismissed sheet down on a phone, and shrinks a menu on a computer', async () => {
    const scope = document.createElement('div');
    const shade = animated(); shade.el.className = 'scrim';
    const pop = animated(); pop.el.className = 'menu';
    scope.append(shade.el, pop.el);
    media();   // a phone: no mouse
    dismissMenu(scope, vi.fn());
    expect(pop.runs[0]!.frames[1]).toEqual({ transform: 'translateY(100%)' });
    expect(shade.runs[0]!.frames[1]).toEqual({ opacity: 0 });
    vi.restoreAllMocks(); media('(hover: hover) and (pointer: fine) and (min-width: 600px)');
    const done = vi.fn();
    dismissMenu(scope, done);
    expect(pop.runs[1]!.frames[1]).toEqual({ opacity: 0, transform: 'scale(.96)' });
    await pop.finish();
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe('the information page closing on a phone', () => {
  it('UX-5: only fades, as it came in, and goes at once on a wide screen', async () => {
    media('(max-width: 1199.98px)');
    const page = animated();
    const done = vi.fn();
    leaveSheet(page.el, done);
    expect(page.runs[0]!.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    await page.finish();
    expect(done).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks(); media();
    const wide = vi.fn();
    leaveSheet(animated().el, wide);
    expect(wide).toHaveBeenCalledTimes(1);
  });
});

describe('the information panel closing', () => {
  /** The chat as it is with the panel beside the thread: three columns. */
  const open = () => {
    const chat = animated(); chat.el.className = 'chat';
    chat.el.style.gridTemplateColumns = '360px 580px 340px';
    const panel = document.createElement('aside'); chat.el.append(panel); document.body.append(chat.el);
    return { chat, panel };
  };

  it('UX-5: goes out to the right on a wide screen, its column shrinking to nothing, then closes', async () => {
    media('(min-width: 1200px)');
    const { chat, panel } = open();
    const done = vi.fn();
    leaveInfo(panel, done);
    expect(chat.runs[0]!.frames).toEqual([{ gridTemplateColumns: '360px 580px 340px' }, { gridTemplateColumns: '360px 920px 0px' }]);
    expect(chat.runs[0]!.ms).toBe(180);
    expect(done).not.toHaveBeenCalled();
    await chat.finish();
    expect(done).toHaveBeenCalledTimes(1);
    chat.el.remove();
  });

  it('UX-5: closes at once where it is not a panel beside the conversation', () => {
    media();
    const { chat, panel } = open();
    const done = vi.fn();
    leaveInfo(panel, done);
    expect(chat.runs).toHaveLength(0);
    expect(done).toHaveBeenCalledTimes(1);
    chat.el.remove();
  });
});

describe('a dialog closing', () => {
  const dialog = () => { const a = animated(); (a.el as unknown as { open: boolean }).open = true; return a; };

  it('UX-5: on a computer shrinks a little and fades with its shade, then closes it', async () => {
    media();
    const a = dialog();
    const done = vi.fn();
    dismissDialog(a.el, done);
    expect(done).not.toHaveBeenCalled();
    expect(a.runs).toHaveLength(2);   // the shade (::backdrop) and the dialog
    expect(a.runs.map((r) => r.ms)).toEqual([120, 120]);
    expect(a.runs[1]!.frames).toEqual([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }]);
    await a.finish();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('UX-5: on a phone slides down as a sheet', async () => {
    media('(max-width: 640px)');
    const a = dialog();
    const done = vi.fn();
    dismissDialog(a.el, done);
    expect(a.runs[1]!.ms).toBe(180);
    expect(a.runs[1]!.frames[1]).toEqual({ transform: 'translateY(100%)' });
    await a.finish();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('UX-5: goes at once for less motion, for a dialog the browser already closed, and for none', () => {
    media('(prefers-reduced-motion: reduce)');
    const a = dialog();
    const d1 = vi.fn(); dismissDialog(a.el, d1);
    expect(d1).toHaveBeenCalledTimes(1);
    expect(a.runs).toHaveLength(0);
    media();
    const closed = animated();
    const d2 = vi.fn(); dismissDialog(closed.el, d2);
    expect(d2).toHaveBeenCalledTimes(1);
    const d3 = vi.fn(); dismissDialog(null, d3);
    expect(d3).toHaveBeenCalledTimes(1);
  });
});

describe('a phone\'s conversation opening and closing', () => {
  /** A browser with view transitions: the update runs when the test says (after the old page is pictured), the transition ends when it says. */
  function browser() {
    const updates: Array<() => void> = [];
    const ends: Array<() => void> = [];
    const start = vi.fn((update: () => void) => {
      updates.push(update);
      return { ready: Promise.resolve(), finished: new Promise<void>((resolve) => { ends.push(resolve); }) };
    });
    Object.defineProperty(document, 'startViewTransition', { value: start, configurable: true });
    return { start, updates, end: async () => { ends.at(-1)!(); await Promise.resolve(); await Promise.resolve(); } };
  }
  afterEach(() => { delete (document as { startViewTransition?: unknown }).startViewTransition; delete document.documentElement.dataset.slide; });

  it('UX-5: slides the picture of the page, tells the stylesheet which way, and lets go when it has ended', async () => {
    media('(max-width: 899.98px)');
    const b = browser();
    const change = vi.fn();
    slideThread('in', change);
    expect(b.start).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.slide).toBe('in');
    expect(change).not.toHaveBeenCalled();   // the browser runs it once it has pictured the old page
    b.updates[0]!();
    expect(change).toHaveBeenCalledTimes(1);
    await b.end();
    expect(document.documentElement.dataset.slide).toBeUndefined();
    slideThread('out', change);
    expect(document.documentElement.dataset.slide).toBe('out');
  });

  it('UX-5: just changes the page on a wide screen, for less motion, and where the browser has no view transitions', () => {
    const b = browser();
    const wide = vi.fn();
    media();
    slideThread('in', wide);
    expect(wide).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks(); media('(max-width: 899.98px)', '(prefers-reduced-motion: reduce)');
    const calm = vi.fn();
    slideThread('out', calm);
    expect(calm).toHaveBeenCalledTimes(1);
    expect(b.start).not.toHaveBeenCalled();
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    vi.restoreAllMocks(); media('(max-width: 899.98px)');
    const old = vi.fn();
    slideThread('in', old);
    expect(old).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.slide).toBeUndefined();
  });
});
