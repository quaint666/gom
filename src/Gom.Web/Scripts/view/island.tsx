import { render as renderLit, type TemplateResult } from 'lit-html';
import { useLayoutEffect, useRef } from 'preact/hooks';

/**
 * A part not yet moved to Preact keeps drawing with lit-html: this gives it a box in the Preact tree and draws it there at every
 * drawing of the page. It goes away with lit-html, when the last part has moved. The box takes no room of its own (`.lit-island`).
 */
export function LitIsland({ draw }: { draw: () => TemplateResult | undefined }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (box.current) renderLit(draw() ?? '', box.current); });
  return <div ref={box} class="lit-island" />;
}
