import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { dismissDialog } from '../motion.js';
import { LANGUAGES, language, rememberLanguage, say, type Language } from '../say.js';
import { LIFT_MAX, LIFT_MIN, applyBlack, applyLift, applyPalette, chooseScheme, rememberPattern, type Choice, type Palette, type Pattern } from '../theme.js';
import { outside } from '../ui.js';
import * as icons from '../view/icons.js';
import { LookPicker, type LookTab } from '../view/lookpicker.js';
import { Segmented } from '../view/ui.js';
import { useSettings } from './context.js';

/** The choices for the colour scheme, in the order shown. */
export const SCHEMES: ReadonlyArray<readonly [Choice, string]> = [['system', say.settings.schemeSystem], ['light', say.settings.schemeLight], ['dark', say.settings.schemeDark]];

/** Colour and background: one row with your choice, opening a sheet with a preview and three tabs (Scripts/view/lookpicker.tsx). */
function LookRow({ open }: { open: () => void }) {
  const { store } = useSettings();
  const palette = store.palette.value;
  const pattern = store.pattern.value;
  return (
    <button class="lookrow" type="button" data-look-open="" aria-haspopup="dialog" onClick={open}>
      <span class="dot" data-palette={palette} aria-hidden="true" />
      <span class="thumb" data-palette={palette} aria-hidden="true"><span class="backdrop" data-pattern={pattern} /></span>
      <span class="t"><b>{say.settings.palettes[palette]}</b><small>{say.settings.patterns[pattern]}</small></span>
      <span class="chev">{icons.chevron()}</span></button>
  );
}

function LookSheet({ tab, setTab, done }: { tab: LookTab; setTab: (tab: LookTab) => void; done: () => void }) {
  const { api, store, busy } = useSettings();
  const dialog = useRef<HTMLDialogElement>(null);
  // Drawn open, as a modal, once.
  useLayoutEffect(() => { const d = dialog.current; if (d && !d.open) { if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); } });
  const close = () => dismissDialog(dialog.current, done);

  /** The person's colour: drawn at once, then saved with their account; put back, with the reason, if the server says no. */
  async function choosePalette(chosen: Palette): Promise<void> {
    const before = store.palette.value;
    store.palette.value = chosen; store.error.value = null; applyPalette(chosen);
    const result = await api.setPalette(chosen);
    if (result.ok) return;
    store.palette.value = before; applyPalette(before); store.error.value = result;
  }

  /** The background behind the person's messages: remembered at once, then saved with their account; put back if the server says no. */
  async function choosePattern(chosen: Pattern): Promise<void> {
    const before = store.pattern.value;
    store.pattern.value = chosen; store.error.value = null; rememberPattern(chosen);
    const result = await api.setPattern(chosen);
    if (result.ok) return;
    store.pattern.value = before; rememberPattern(before); store.error.value = result;
  }

  const palette = store.palette.value;
  const pattern = store.pattern.value;
  return (
    <dialog ref={dialog} class="pcard look" aria-labelledby="look-title" data-look-panel="" data-modal="" onClose={close} onClick={outside(close)}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
      <div class="pcard-head look-head"><h2 id="look-title">{say.chat.look}</h2><button class="ib" type="button" aria-label={say.common.close} onClick={close}>{icons.close()}</button></div>
      <LookPicker tab={tab} onTab={setTab} palette={palette} pattern={pattern} each={false} disabled={busy}
        onPalette={(chosen) => { if (chosen !== null) void choosePalette(chosen); }} onPattern={(chosen) => { if (chosen !== null) void choosePattern(chosen); }} />
      <button class="btn" type="button" data-look-done="" onClick={close}>{say.chat.lookDone}</button>
    </dialog>
  );
}

export function AppearancePart() {
  const { api, go, store, busy, start, stop } = useSettings();
  const [looking, setLooking] = useState<{ tab: LookTab } | null>(null);
  const scheme = store.scheme.value;
  const black = store.black.value;
  const lift = store.lift.value;

  /** The person's language for every device: saved with their account, then this page again in it. */
  async function chooseLanguage(chosen: Language): Promise<void> {
    if (!start()) return;
    store.error.value = null;
    const result = await api.setLanguage(chosen);
    if (!result.ok) { stop(); store.error.value = result; return; }
    rememberLanguage(chosen);   // the page is loaded again in the new language: it stays off until then
    const section = store.section.value;
    go(section === null ? '/settings' : `/settings/${section}`);
  }

  return (
    <>
      <h2 class="section">{say.settings.schemeHeading}</h2>
      <div data-scheme=""><Segmented name="scheme" label={say.settings.scheme} value={scheme} options={SCHEMES}
        onChange={(value) => { store.scheme.value = value; chooseScheme(value); }} /></div>
      <div class="field" data-dark-lift="">
        <label for="lift">{say.settings.darkDepth}</label>
        <input id="lift" name="lift" type="range" min={LIFT_MIN} max={LIFT_MAX} step={1} value={String(lift)} disabled={black} aria-describedby="lift-note"
          onInput={(e) => { const value = Number(e.currentTarget.value); store.lift.value = value; applyLift(value); }} />
        <div class="lift-ends" aria-hidden="true"><span>{say.settings.darkDeeper}</span><span>{say.settings.darkLighter}</span></div>
        <p class="hint" id="lift-note">{say.settings.darkDepthNote}</p></div>
      <div class="pick"><input type="checkbox" id="black" data-black-switch="" aria-describedby="black-note" checked={black}
        onChange={(e) => { const on = e.currentTarget.checked; store.black.value = on; applyBlack(on); }} />
        <label for="black">{say.settings.black}</label></div>
      <p class="hint" id="black-note">{say.settings.blackNote}</p>
      <h2 class="section">{say.chat.look}</h2>
      <LookRow open={() => setLooking({ tab: 'colour' })} />
      {looking === null ? null : <LookSheet tab={looking.tab} setTab={(tab) => setLooking({ tab })} done={() => setLooking(null)} />}
      <h2 class="section">{say.settings.language}</h2>
      <div data-language=""><Segmented name="language" label={say.settings.language} value={language} options={LANGUAGES}
        onChange={(value) => { if (!busy) void chooseLanguage(value); }} /></div>
    </>
  );
}
