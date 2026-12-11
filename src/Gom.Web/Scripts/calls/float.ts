import { nothing, render, type TemplateResult } from 'lit-html';
import { shapePictures } from './shape.js';

/**
 * A computer's call in a small window that stays over other programs (the browser's Document Picture-in-Picture: Chrome, Edge,
 * Firefox). The window starts blank, so it takes the page's styles and theme; what is drawn in it is `call.ts`'s.
 */
export interface FloatingWindows {
  /** A new floating window; the browser allows it only on a click, or by its own choice (`auto`). */
  open(width: number, height: number): Promise<Window>;
  /** Lets the browser open one by itself, such as on a switch to another tab; null takes that back. */
  auto(open: (() => void) | null): void;
}

export interface Float {
  readonly open: boolean;
  /** Opens the window; nothing happens when the browser refuses. */
  show(): Promise<void>;
  draw(content: TemplateResult): void;
  close(): void;
}

const SIZE = { width: 360, height: 270 };

/** [left] hears of a window the person closed (not one this closed). */
export function createFloat(windows: FloatingWindows | undefined, left: () => void): Float {
  let window_: Window | null = null;
  let opening = false;
  /** A close asked for while the window was still opening. */
  let unwanted = false;

  function dress(w: Window): void {
    for (const attribute of document.documentElement.attributes) w.document.documentElement.setAttribute(attribute.name, attribute.value);
    for (const style of document.querySelectorAll('link[rel="stylesheet"], style')) w.document.head.append(w.document.importNode(style, true));
    w.document.title = document.title;
  }

  return {
    get open() { return window_ !== null; },
    async show() {
      if (windows === undefined || window_ !== null || opening) return;
      opening = true;
      unwanted = false;
      const w = await windows.open(SIZE.width, SIZE.height).catch(() => null);
      opening = false;
      if (w === null) return;
      if (unwanted) { w.close(); return; }
      window_ = w;
      dress(w);
      w.addEventListener('resize', () => shapePictures(w.document.body));
      w.addEventListener('pagehide', () => { if (window_ !== w) return; window_ = null; left(); });
    },
    draw(content) {
      if (window_ === null) return;
      render(content, window_.document.body);
      shapePictures(window_.document.body);
    },
    close() {
      unwanted = true;
      const w = window_;
      if (w === null) return;
      window_ = null;
      render(nothing, w.document.body);
      w.close();
    },
  };
}
