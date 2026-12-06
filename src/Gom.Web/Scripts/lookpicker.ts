import { html, nothing, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { say } from './say.js';
import { GRADIENTS, PALETTES, PATTERNS, storedPalette, storedPattern, type Palette, type Pattern } from './theme.js';

/** The three groups of choices: plain colours, colours that change (gradients), and the background behind the messages. */
export type LookTab = 'colour' | 'gradient' | 'pattern';

const SOLIDS: readonly Palette[] = PALETTES.filter((p) => !GRADIENTS.includes(p));

export interface LookPicker {
  tab: LookTab;
  onTab: (tab: LookTab) => void;
  /** What is chosen; null is "each person's own", which only a conversation's look has. */
  palette: Palette | null;
  pattern: Pattern | null;
  /** Whether "each person's own" is offered first in each group (a conversation's look, not Settings). */
  each: boolean;
  disabled?: boolean;
  onPalette: (palette: Palette | null) => void;
  onPattern: (pattern: Pattern | null) => void;
}

/**
 * Colour and background, chosen by sight: a small preview of a conversation in the choice, three tabs, and the open tab's dots or
 * tiles in a box that scrolls (the tabs, the preview and the caption stay where they are). Names are for screen readers and the
 * caption; the dots and tiles carry none. Settings and a conversation's own look both draw it.
 */
export function lookPicker(o: LookPicker): TemplateResult {
  const shownPalette = o.palette ?? storedPalette();
  const shownPattern = o.pattern ?? storedPattern();
  const colourName = o.palette === null ? say.chat.lookEach : say.settings.palettes[o.palette];
  const patternName = o.pattern === null ? say.chat.lookEach : say.settings.patterns[o.pattern];

  const tab = (id: LookTab, label: string) => html`
    <button class="tab" type="button" role="tab" data-look-tab=${id} aria-selected=${o.tab === id ? 'true' : 'false'} @click=${() => o.onTab(id)}>${label}</button>`;
  const dot = (value: Palette) => html`
    <label class="swatch"><input type="radio" name="look-palette" value=${value} .checked=${live(o.palette === value)} ?disabled=${o.disabled}
      @change=${() => o.onPalette(value)}><span class="dot" data-palette=${value} aria-hidden="true"></span><span class="sr-only">${say.settings.palettes[value]}</span></label>`;
  const eachDot = html`
    <label class="swatch"><input type="radio" name="look-palette" value="" .checked=${live(o.palette === null)} ?disabled=${o.disabled}
      @change=${() => o.onPalette(null)}><span class="dot each" aria-hidden="true"></span><span class="sr-only">${say.chat.lookEach}</span></label>`;
  const tile = (value: Pattern | null) => html`
    <label class="pattern-tile"><input type="radio" name="look-pattern" value=${value ?? ''} .checked=${live(o.pattern === value)} ?disabled=${o.disabled}
      @change=${() => o.onPattern(value)}><span class="backdrop" data-pattern=${value ?? storedPattern()} data-palette=${o.palette ?? nothing} aria-hidden="true"></span>
      <span class="sr-only">${value === null ? say.chat.lookEach : say.settings.patterns[value]}</span></label>`;

  const [group, note] = o.tab === 'colour' ? [html`
      <fieldset class="swatches" data-look-colours><legend class="sr-only">${say.chat.lookColour}</legend>
        ${o.each ? eachDot : nothing}${SOLIDS.map(dot)}</fieldset>`, say.settings.paletteNote]
    : o.tab === 'gradient' ? [html`
      <fieldset class="swatches" data-look-gradients><legend class="sr-only">${say.chat.lookGradient}</legend>${GRADIENTS.map(dot)}</fieldset>`, say.settings.gradientsNote]
    : [html`
      <fieldset class="patterns" data-look-patterns><legend class="sr-only">${say.chat.lookPattern}</legend>
        ${o.each ? tile(null) : nothing}${PATTERNS.map(tile)}</fieldset>`, say.settings.patternNote];

  return html`
    <div class="look-preview" data-look-preview data-palette=${shownPalette} aria-hidden="true">
      <span class="backdrop" data-pattern=${shownPattern}></span>
      <div class="look-bubbles"><span class="lb them">${say.chat.lookThem}</span><span class="lb me">${say.chat.lookMe}</span></div>
    </div>
    <div class="tabs" role="tablist" aria-label=${say.chat.look}>${tab('colour', say.chat.lookColour)}${tab('gradient', say.chat.lookGradient)}${tab('pattern', say.chat.lookPattern)}</div>
    <p class="hint look-note" id="look-tab-note">${note}</p>
    <div class="look-body" role="tabpanel" aria-describedby="look-tab-note">${group}</div>
    <p class="look-caption" data-look-caption><b>${colourName}</b> · ${patternName}</p>`;
}
