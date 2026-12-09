import { html, nothing, type TemplateResult } from 'lit-html';
import type { CustomPack } from '../api.js';
import { EMOJI_GROUPS, emojiOf, recentEmoji, rememberEmoji } from '../emoji.js';
import * as icons from '../icons.js';
import { say } from '../say.js';
import { STICKER_PACKS, recentStickers, stickerName, stickerUrl } from '../stickers.js';
import type { Page } from './page.js';

/** What the panel needs from the composer around it. */
export interface PickerContext {
  openId(): string | null;
  setDraft(conversation: string, text: string): void;
  sendSticker(conversation: string, code: string): void;
}

/** The panel of emoji and stickers under the message field, and the button that opens it. */
export function createPicker(page: Page, chat: PickerContext) {
  const { root, api, update } = page;
  /** The panel under the composer, open on its emoji or its sticker tab; the tab last used is remembered on this device. */
  let picker: 'emoji' | 'stickers' | null = null;
  /** The pack of stickers shown: -1 is "Gần đây" (the ones this device sent lately). */
  let stickerPack = -1;
  /**
   * The owner's packs for the open conversation (a pack may be only in some), asked for the first time its stickers are shown, after
   * Gom's own in the picker; `packsFor` says which conversation they are for.
   */
  let customPacks: CustomPack[] | null = null;
  let packsFor: string | null = null;
  function loadCustomPacks(): void {
    const id = chat.openId();
    if (id === null || (packsFor === id && customPacks !== null)) return;
    packsFor = id; customPacks = [];
    void api.stickerPacks(id).then((r) => {
      if (packsFor !== id) return;
      if (r.ok) { customPacks = r.data.filter((p) => p.stickers.length > 0); update(); } else customPacks = null;
    });
  }
  /** The group of emoji shown: -1 is "Gần đây". */
  let emojiGroup = recentEmoji().length > 0 ? -1 : 0;

  /** The panel under the composer, where the keyboard would be: a tab of emoji and a tab of stickers. */
  const pickerPanel = (id: string, tab: 'emoji' | 'stickers') => html`
    <div class="picker" data-picker
      @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { picker = null; update(); root.querySelector<HTMLButtonElement>('[data-picker-toggle]')?.focus(); } }}>
      <div class="picker-tabs" role="tablist" aria-label=${say.chat.picker}>
        <button class="ptab" type="button" role="tab" data-tab="emoji" aria-selected=${tab === 'emoji' ? 'true' : 'false'} @click=${() => showTab('emoji')}>Emoji</button>
        <button class="ptab" type="button" role="tab" data-tab="stickers" aria-selected=${tab === 'stickers' ? 'true' : 'false'} @click=${() => showTab('stickers')}>${say.common.sticker}</button>
      </div>
      ${tab === 'emoji' ? emojiPanel(id) : stickerPanel(id)}
    </div>`;

  /** The emoji, a group at a time (the ones used lately first, when there are some). A tap puts one where the cursor was. */
  const emojiPanel = (id: string) => {
    const recent = recentEmoji();
    const group = emojiGroup === -1 && recent.length === 0 ? 0 : emojiGroup;
    const shown = group === -1 ? recent : emojiOf(group);
    const chooser = (index: number, face: string, name: string) => html`
      <button class="egroup" type="button" data-emoji-group=${index} aria-label=${name} aria-pressed=${group === index ? 'true' : 'false'}
        @click=${() => { emojiGroup = index; update(); }}>${face}</button>`;
    return html`
      <section class="emojis" role="tabpanel" aria-label="Emoji" data-emoji-panel>
        <div class="egroups">${recent.length > 0 ? chooser(-1, '🕘', say.common.recent) : nothing}${EMOJI_GROUPS.map((g, i) => chooser(i, emojiOf(i)[0] ?? '', say.emojiGroups[g.key]))}</div>
        <h3>${group === -1 ? say.common.recent : say.emojiGroups[EMOJI_GROUPS[group]!.key]}</h3>
        <div class="e-grid">${shown.map((e) => html`<button class="e-pick" type="button" data-emoji=${e} aria-label=${e} @click=${() => insertEmoji(id, e)}>${e}</button>`)}</div>
      </section>`;
  };

  /**
   * The stickers, a pack at a time, as the emoji are shown a group at a time; "Gần đây" (sent lately from this device) comes first once
   * there are some. Only the pack shown is fetched. A tap sends one at once, as Zalo does.
   */
  const stickerPanel = (id: string) => {
    const recent = recentStickers();
    // Gom's own packs, then the owner's.
    const packs: { name: string; codes: readonly string[] }[] = [
      ...STICKER_PACKS.map((p) => ({ name: say.emojiGroups[p.key], codes: p.codes })),
      ...(packsFor === chat.openId() ? customPacks ?? [] : []).map((p) => ({ name: p.name, codes: p.stickers.map((s) => s.code) })),
    ];
    const pack = stickerPack === -1 && recent.length === 0 ? 0 : stickerPack;
    const shown = pack === -1 ? recent : packs[pack]?.codes ?? [];
    const tile = (code: string) => html`<button class="stk-pick" type="button" data-send-sticker=${code} aria-label=${say.chat.sendSticker(stickerName(code))}
      @click=${() => chat.sendSticker(id, code)}><img src=${stickerUrl(code)} alt="" loading="lazy" width="56" height="56" draggable="false"></button>`;
    const chooser = (index: number, face: TemplateResult | string, name: string) => html`
      <button class="egroup" type="button" data-sticker-pack=${index} aria-label=${name} aria-pressed=${pack === index ? 'true' : 'false'}
        @click=${() => { stickerPack = index; update(); }}>${face}</button>`;
    return html`
      <section class="stickers" role="tabpanel" aria-label=${say.common.sticker} data-sticker-panel>
        <div class="egroups">${recent.length > 0 ? chooser(-1, '🕘', say.common.recent) : nothing}${packs.map((p, i) =>
          chooser(i, html`<img src=${stickerUrl(p.codes[0]!)} alt="" width="26" height="26" draggable="false">`, p.name))}</div>
        <h3>${pack === -1 ? say.common.recent : packs[pack]?.name ?? ''}</h3>
        <div class="stk-grid" data-shown-stickers>${shown.map(tile)}</div>
        <p class="credit">${say.chat.stickerCredit}</p>
      </section>`;
  };

  const PICKER_TAB = 'gom-picker-tab';

  /** Opens or closes the panel, on the tab used last. Opening it puts the keyboard away on a phone, so the panel takes its place. */
  function togglePicker(): void {
    if (picker !== null) { picker = null; update(); return; }
    picker = ((): 'emoji' | 'stickers' => { try { return localStorage.getItem(PICKER_TAB) === 'emoji' ? 'emoji' : 'stickers'; } catch { return 'stickers'; } })();
    // Opens on "Gần đây" when there are some, else on the first pack; it then stays where the person put it, sending or not.
    stickerPack = recentStickers().length > 0 ? -1 : 0;
    if (picker === 'stickers') loadCustomPacks();
    root.querySelector<HTMLTextAreaElement>('.composer textarea')?.blur();
    update();
  }

  function showTab(tab: 'emoji' | 'stickers'): void {
    picker = tab;
    if (tab === 'stickers') loadCustomPacks();
    try { localStorage.setItem(PICKER_TAB, tab); } catch { /* just not remembered */ }
    update();
  }

  /** Puts an emoji in the message field where the cursor was (it stays where it is after the field loses focus), without opening the keyboard. */
  function insertEmoji(id: string, emoji: string): void {
    const field = root.querySelector<HTMLTextAreaElement>('.composer textarea');
    if (field === null) return;
    field.setRangeText(emoji, field.selectionStart, field.selectionEnd, 'end');
    chat.setDraft(id, field.value);
    rememberEmoji(emoji);
    update();
  }

  // A press anywhere outside the emoji and sticker panel (and its button, which toggles it) closes the panel.
  document.addEventListener('pointerdown', (e) => {
    if (picker === null) return;
    const target = e.target as Element | null;
    if (target?.closest?.('[data-picker], [data-picker-toggle]')) return;
    picker = null;
    update();
  }, true);

  return {
    isOpen: (): boolean => picker !== null,
    /** Puts the panel away; the caller draws. */
    close(): void { picker = null; },
    button: () => html`<button class="ib picker-btn" type="button" data-picker-toggle aria-label=${say.chat.picker} aria-expanded=${picker !== null ? 'true' : 'false'}
              @click=${togglePicker}>${icons.smile()}</button>`,
    panel: (conversation: string) => picker === null ? nothing : pickerPanel(conversation, picker),
  };
}
