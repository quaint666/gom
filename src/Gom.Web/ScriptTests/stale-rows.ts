import { Fragment, createElement, render, type ComponentChildren } from 'preact';
import { Kept } from '../Scripts/view/kept.js';

/**
 * Watches every part kept until its inputs change (`view/kept.ts`; a message's row) in every test: each time the page leaves one as it
 * is, drawing it afresh must give what it drew before. If not, something it shows is missing from its inputs, and a person would go on
 * seeing the old thing. `setup.ts` fails the test that found it. It can only see what a test makes happen.
 */
export const staleParts: string[] = [];

type Draw = () => ComponentChildren;

function html(draw: Draw): string {
  const apart = document.createElement('div');
  render(createElement(Fragment, null, draw()), apart);
  const out = apart.innerHTML;
  render(null, apart);
  return out;
}

/** What each part gave when it was last drawn. */
const drawn = new WeakMap<Kept, string>();
const { render: draw, shouldComponentUpdate: changed } = Kept.prototype;

Kept.prototype.render = function (this: Kept) {
  drawn.set(this, html(this.props.draw));
  return draw.call(this);
};

Kept.prototype.shouldComponentUpdate = function (this: Kept, next: Kept['props']) {
  const redraw = changed.call(this, next);
  // The same props again is a signal asking before the page has drawn: only a drawing by the page hands new ones.
  if (!redraw && next !== this.props) {
    const was = drawn.get(this), now = html(next.draw);
    if (was !== undefined && was !== now) {
      let at = 0;
      while (was[at] === now[at]) at++;
      staleParts.push(`left as …${was.slice(Math.max(0, at - 80), at + 60)}… when it would now be …${now.slice(Math.max(0, at - 80), at + 60)}…`);
    }
  }
  return redraw;
};
