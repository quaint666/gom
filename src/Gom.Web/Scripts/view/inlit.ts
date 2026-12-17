import { html, type TemplateResult } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { render, type ComponentChild } from 'preact';

/**
 * The other way round from `island.tsx`: a part already in Preact, inside a page still drawn with lit-html. It is drawn, at every
 * drawing of the page, into a box that takes no room of its own (`.lit-island`). It goes away with lit-html.
 */
export const inLit = (view: () => ComponentChild): TemplateResult =>
  html`<div class="lit-island" ${ref((box) => { if (box) render(view(), box as HTMLElement); })}></div>`;
