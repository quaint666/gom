import { render, type ComponentChild } from 'preact';

/** What a page's `mountX(root, ...)` does with its view: draws it into `root`, now. A page that mounts again replaces the old one. */
export function mountView(root: HTMLElement, view: ComponentChild): void {
  render(null, root);
  render(view, root);
}
