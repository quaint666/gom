import { say } from '../say.js';
import { PALETTES, PATTERNS, storedPalette, storedPattern, type Palette, type Pattern } from '../theme.js';

/** The two groups of choices: the colour pair, and the background behind the messages. */
export type LookTab = 'colour' | 'pattern';

export interface LookPickerProps {
  tab: LookTab;
  onTab: (tab: LookTab) => void;
  /** What is chosen; null is "each person's own", which only a conversation's look has. */
  palette: Palette | null;
  pattern: Pattern | null;
  /** Whether "each person's own" is offered first in each group (a conversation's look, not Settings). */
  each: boolean;
  /** What the "each" choice is called: "each person's own" for the shared look, "the same as everyone's" for your own. */
  eachLabel?: string;
  disabled?: boolean;
  onPalette: (palette: Palette | null) => void;
  onPattern: (pattern: Pattern | null) => void;
}

/**
 * Colour and background, chosen by sight: a small preview of a conversation in the choice, two tabs, and the open tab's dots or
 * tiles in a box that scrolls (the tabs, the preview and the caption stay where they are). Names are for screen readers and the
 * caption; the dots and tiles carry none. Settings and a conversation's own look both draw it.
 */
export function LookPicker(o: LookPickerProps) {
  const shownPalette = o.palette ?? storedPalette();
  const shownPattern = o.pattern ?? storedPattern();
  const each = o.eachLabel ?? say.chat.lookEach;
  const colourName = o.palette === null ? each : say.settings.palettes[o.palette];
  const patternName = o.pattern === null ? each : say.settings.patterns[o.pattern];

  const tab = (id: LookTab, label: string) => (
    <button class="tab" type="button" role="tab" data-look-tab={id} aria-selected={o.tab === id ? 'true' : 'false'} onClick={() => o.onTab(id)}>{label}</button>
  );
  const dot = (value: Palette) => (
    <label class="swatch"><input type="radio" name="look-palette" value={value} checked={o.palette === value} disabled={o.disabled}
      onChange={() => o.onPalette(value)} /><span class="dot" data-palette={value} aria-hidden="true" /><span class="sr-only">{say.settings.palettes[value]}</span></label>
  );
  const eachDot = (
    <label class="swatch"><input type="radio" name="look-palette" value="" checked={o.palette === null} disabled={o.disabled}
      onChange={() => o.onPalette(null)} /><span class="dot each" aria-hidden="true" /><span class="sr-only">{each}</span></label>
  );
  const tile = (value: Pattern | null) => (
    <label class="pattern-tile"><input type="radio" name="look-pattern" value={value ?? ''} checked={o.pattern === value} disabled={o.disabled}
      onChange={() => o.onPattern(value)} /><span class="backdrop" data-pattern={value ?? storedPattern()} data-palette={o.palette ?? undefined} aria-hidden="true" />
      <span class="sr-only">{value === null ? each : say.settings.patterns[value]}</span></label>
  );

  const [group, note] = o.tab === 'colour'
    ? [<fieldset class="swatches" data-look-colours=""><legend class="sr-only">{say.chat.lookColour}</legend>{o.each ? eachDot : null}{PALETTES.map(dot)}</fieldset>, say.settings.paletteNote]
    : [<fieldset class="patterns" data-look-patterns=""><legend class="sr-only">{say.chat.lookPattern}</legend>{o.each ? tile(null) : null}{PATTERNS.map(tile)}</fieldset>, say.settings.patternNote];

  return (
    <>
      <div class="look-preview" data-look-preview="" data-palette={shownPalette} aria-hidden="true">
        <span class="backdrop" data-pattern={shownPattern} />
        <div class="look-bubbles"><span class="lb them">{say.chat.lookThem}</span><span class="lb me">{say.chat.lookMe}</span></div>
      </div>
      <div class="tabs" role="tablist" aria-label={say.chat.look}>{tab('colour', say.chat.lookColour)}{tab('pattern', say.chat.lookPattern)}</div>
      {/* The note is Settings' words ("only you see this"), so not under a conversation's look. */}
      {o.each ? null : <p class="hint look-note" id="look-tab-note">{note}</p>}
      <div class="look-body" role="tabpanel" aria-describedby={o.each ? undefined : 'look-tab-note'}>{group}</div>
      <p class="look-caption" data-look-caption=""><b>{colourName}</b>{patternName === colourName ? null : <> · {patternName}</>}</p>
    </>
  );
}
