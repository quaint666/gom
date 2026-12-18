import type { ComponentChildren } from 'preact';
import type { CustomPack } from '../api.js';
import { EMOJI_GROUPS, emojiOf, recentEmoji, rememberEmoji } from '../emoji.js';
import * as icons from '../view/icons.js';
import { say } from '../say.js';
import { STICKER_PACKS, recentStickers, stickerName, stickerUrl } from '../stickers.js';
import type { Page } from './page.js';

/** What the panel needs from the composer around it. */
export interface PickerContext {
  openId(): string | null;
  setDraft(conversation: string, text: string): void;
  sendSticker(conversation: string, code: string): void;
  /** Goes to "Nhãn dán của tôi" (the gear), or to editing one of your own packs. */
  manage(): void;
  edit(pack: string): void;
}

/** The panel of emoji and stickers under the message field, and the button that opens it. */
export function createPicker(page: Page, chat: PickerContext) {
  const { root, api, deps, update } = page;
  /** The panel under the composer, open on its emoji or its sticker tab; the tab last used is remembered on this device. */
  let picker: 'emoji' | 'stickers' | null = null;
  /** The pack of stickers shown: -1 is "Gần đây" (the ones this device sent lately). */
  let stickerPack = -1;
  /** The packs in your picker (made, saved, the owner's standard), asked for each time the sticker tab opens; null until then. */
  let customPacks: CustomPack[] | null = null;
  function loadCustomPacks(): void {
    void api.stickerPacks().then((r) => {
      if (r.ok) { customPacks = r.data.filter((p) => p.stickers.length > 0 && !p.hidden); update(); } else customPacks = null;
    });
  }
  /** A pack taken out of the panel a moment ago (unsaved or hidden), with its undo; the server is told when the moment passes. */
  let taken: { pack: CustomPack; how: 'unsave' | 'hide'; timer: number } | null = null;
  const UNDO_MS = 5000;
  function settle(): void {
    if (taken === null) return;
    const t = taken; taken = null;
    customPacks = customPacks?.filter((p) => p.id !== t.pack.id) ?? null;
    deps.timer.clear(t.timer);
    void (t.how === 'unsave' ? api.unsaveStickerPack(t.pack.id) : api.hideStickerPack(t.pack.id));
  }
  function take(pack: CustomPack, how: 'unsave' | 'hide'): void {
    settle();
    taken = { pack, how, timer: deps.timer.set(() => settle(), UNDO_MS) };
    update();
  }
  function undo(): void {
    if (taken === null) return;
    deps.timer.clear(taken.timer);
    taken = null;
    update();
  }
  /** The group of emoji shown: -1 is "Gần đây". */
  let emojiGroup = recentEmoji().length > 0 ? -1 : 0;

  /** The panel under the composer, where the keyboard would be: a tab of emoji and a tab of stickers. */
  const pickerPanel = (id: string, tab: 'emoji' | 'stickers') => (
    <div class="picker" data-picker=""
      onKeyDown={(e) => { if (e.key === 'Escape') { picker = null; update(); root.querySelector<HTMLButtonElement>('[data-picker-toggle]')?.focus(); } }}>
      <div class="picker-tabs" role="tablist" aria-label={say.chat.picker}>
        <button class="ptab" type="button" role="tab" data-tab="emoji" aria-selected={tab === 'emoji' ? 'true' : 'false'} onClick={() => showTab('emoji')}>Emoji</button>
        <button class="ptab" type="button" role="tab" data-tab="stickers" aria-selected={tab === 'stickers' ? 'true' : 'false'} onClick={() => showTab('stickers')}>{say.common.sticker}</button>
      </div>
      {tab === 'emoji' ? emojiPanel(id) : stickerPanel(id)}
    </div>
  );

  /** Another pack or group is shown from its start, however far the last one was scrolled. */
  const toStart = (): void => {
    const panel = root.querySelector<HTMLElement>('[data-emoji-panel], [data-sticker-panel]');
    if (panel !== null) panel.scrollTop = 0;
  };

  /** The emoji, a group at a time (the ones used lately first, when there are some). A tap puts one where the cursor was. */
  const emojiPanel = (id: string) => {
    const recent = recentEmoji();
    const group = emojiGroup === -1 && recent.length === 0 ? 0 : emojiGroup;
    const shown = group === -1 ? recent : emojiOf(group);
    const chooser = (index: number, face: string, name: string) => (
      <button key={index} class="egroup" type="button" data-emoji-group={index} aria-label={name} aria-pressed={group === index ? 'true' : 'false'}
        onClick={() => { emojiGroup = index; update(); toStart(); }}>{face}</button>
    );
    return (
      <section key="emoji" class="emojis" role="tabpanel" aria-label="Emoji" data-emoji-panel="">
        <div class="egroups">{recent.length > 0 ? chooser(-1, '🕘', say.common.recent) : null}{EMOJI_GROUPS.map((g, i) => chooser(i, emojiOf(i)[0] ?? '', say.emojiGroups[g.key]))}</div>
        <h3>{group === -1 ? say.common.recent : say.emojiGroups[EMOJI_GROUPS[group]!.key]}</h3>
        <div class="e-grid">{shown.map((e) => <button key={e} class="e-pick" type="button" data-emoji={e} aria-label={e} onClick={() => insertEmoji(id, e)}>{e}</button>)}</div>
      </section>
    );
  };

  /**
   * The stickers, a pack at a time, as the emoji are shown a group at a time; "Gần đây" (sent lately from this device) comes first once
   * there are some. Only the pack shown is fetched. A tap sends one at once, as Zalo does.
   */
  const stickerPanel = (id: string) => {
    const recent = recentStickers();
    // What is yours (made, saved: the server sends them newest first) comes first, then Gom's own (the owner's standard packs are with yours).
    const packs: { name: string; codes: readonly string[]; custom?: CustomPack }[] = [
      ...(customPacks ?? []).filter((p) => p.id !== taken?.pack.id).map((p) => ({ name: p.name, codes: p.stickers.map((s) => s.code), custom: p })),
      ...STICKER_PACKS.map((p) => ({ name: say.emojiGroups[p.key], codes: p.codes })),
    ];
    const pack = stickerPack === -1 && recent.length === 0 ? 0 : Math.min(stickerPack, packs.length - 1);
    const shown = pack === -1 ? recent : packs[pack]?.codes ?? [];
    const here = pack === -1 ? undefined : packs[pack]?.custom;
    const tile = (code: string) => <button key={code} class="stk-pick" type="button" data-send-sticker={code} aria-label={say.chat.sendSticker(stickerName(code))}
      onClick={() => chat.sendSticker(id, code)}><img src={stickerUrl(code)} alt="" loading="lazy" width="56" height="56" draggable={false} /></button>;
    const chooser = (index: number, face: ComponentChildren, name: string) => (
      <button key={index} class="egroup" type="button" data-sticker-pack={index} aria-label={name} aria-pressed={pack === index ? 'true' : 'false'}
        onClick={() => { stickerPack = index; update(); toStart(); }}>{face}</button>
    );
    return (
      <section key="stickers" class="stickers" role="tabpanel" aria-label={say.common.sticker} data-sticker-panel="">
        <div class="egroups">{recent.length > 0 ? chooser(-1, '🕘', say.common.recent) : null}{packs.map((p, i) =>
          chooser(i, <img src={stickerUrl(p.codes[0]!)} alt="" width="26" height="26" draggable={false} />, p.name))}
          <button key="manage" class="egroup" type="button" data-manage-stickers="" aria-label={say.stickers.manage} onClick={() => chat.manage()}>{icons.gear()}</button></div>
        <div class="pack-title"><h3>{pack === -1 ? say.common.recent : packs[pack]?.name ?? ''}</h3>
          {here === undefined ? null
            : here.mine ? <button class="btn secondary small" type="button" data-pack-edit="" aria-label={say.stickers.edit} onClick={() => chat.edit(here.id)}>{say.stickers.editShort}</button>
            : here.saved ? <button class="btn secondary small" type="button" data-pack-unsave="" onClick={() => take(here, 'unsave')}>{say.stickers.unsave}</button>
            : here.standard ? <button class="btn secondary small" type="button" data-pack-hide="" onClick={() => take(here, 'hide')}>{say.stickers.hide}</button> : null}</div>
        {taken === null ? null : <p class="hint undo-line" role="status" data-pack-taken="">{taken.how === 'unsave' ? say.stickers.unsaved(taken.pack.name) : say.stickers.hidden(taken.pack.name)}
          <button class="btn secondary small" type="button" data-pack-undo="" onClick={undo}>{say.stickers.undo}</button></p>}
        <div class="stk-grid" data-shown-stickers="">{shown.map(tile)}</div>
        <p class="credit">{say.chat.stickerCredit}</p>
      </section>
    );
  };

  const PICKER_TAB = 'gom-picker-tab';

  /** Opens or closes the panel, on the tab used last. Opening it puts the keyboard away on a phone, so the panel takes its place. */
  function togglePicker(): void {
    if (picker !== null) { picker = null; settle(); update(); return; }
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
    settle();
    update();
  }, true);

  return {
    isOpen: (): boolean => picker !== null,
    /** Puts the panel away; the caller draws. */
    close(): void { picker = null; settle(); },
    button: () => (
      <button class="ib picker-btn" type="button" data-picker-toggle="" aria-label={say.chat.picker} aria-expanded={picker !== null ? 'true' : 'false'} onClick={togglePicker}>{icons.smile()}</button>
    ),
    panel: (conversation: string) => picker === null ? null : picker === null ? null : pickerPanel(conversation, picker),
  };
}
