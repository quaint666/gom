import { html, nothing } from 'lit-html';
import type { Attachment, Conversation, Failure } from '../api.js';
import * as icons from '../icons.js';
import { lookPicker, type LookTab } from '../lookpicker.js';
import { dismissDialog } from '../motion.js';
import { say } from '../say.js';
import type { Palette, Pattern } from '../theme.js';
import { errorBox, outside, segmented } from '../ui.js';
import type { Page } from './page.js';

/** Zalo's choices, which the family knows. The phone works out the end, so "8 in the morning" is its own morning. */
const MUTE_CHOICES: ReadonlyArray<readonly [string, string, (now: Date) => Date | null]> = [
  ['1h', say.chat.muteFor1h, (now) => new Date(now.getTime() + 3_600_000)],
  ['4h', say.chat.muteFor4h, (now) => new Date(now.getTime() + 4 * 3_600_000)],
  ['8am', say.chat.muteTill8, (now) => { const d = new Date(now); d.setHours(8, 0, 0, 0); if (d <= now) d.setDate(d.getDate() + 1); return d; }],
  ['always', say.chat.muteAlways, () => null],
];

/** What these questions need from the page around them. */
export interface ChoicesContext {
  chats(): Conversation[] | null;
  isMuted(c: Conversation): boolean;
}

/** The small questions about a conversation: how long to mute it, its colour and background, and whether to save an app file. */
export function createChoices(page: Page, chat: ChoicesContext) {
  const { root, api, deps, update, fail } = page;
  /** The conversation whose "for how long" choices are open, when its bell was tapped to mute it. */
  let muting: string | null = null;

  /** The colour and background being chosen for a conversation (null: each person's own), from its info panel. */
  let looking: { id: string; scope: 'me' | 'all'; tab: LookTab; palette: string | null; pattern: string | null; busy: boolean; error: Failure | null } | null = null;
  /** What a scope starts from: your own choice for you alone, or the shared one (null: follow the other: shared for you, each person's own for all). */
  const lookOf = (c: Conversation | undefined, scope: 'me' | 'all'): { palette: string | null; pattern: string | null } =>
    scope === 'me' ? { palette: c?.myPalette ?? null, pattern: c?.myPattern ?? null } : { palette: c?.palette ?? null, pattern: c?.pattern ?? null };

  /** An app file whose card was tapped: asked about before it is saved. */
  let appFile: Attachment | null = null;

  /** The bell: one tap turns a muted conversation back on; otherwise it asks for how long. */
  function onBell(c: Conversation): void {
    if (chat.isMuted(c)) void setMuted(c, false, null);
    else { muting = c.id; update(); }
  }

  const muteView = () => {
    const c = muting === null ? undefined : chat.chats()?.find((x) => x.id === muting);
    if (c === undefined) return nothing;
    const close = () => dismissDialog(root.querySelector('[data-mute-panel]'), () => { muting = null; update(); });
    return html`
      <dialog class="pcard mutes" aria-labelledby="mute-title" data-mute-panel data-modal @close=${close} @click=${outside(close)}
        @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
        <div class="pcard-head"><h2 id="mute-title">${say.common.mute}</h2><button class="ib" type="button" aria-label=${say.common.close} @click=${close}>${icons.close()}</button></div>
        <ul class="info-list">${MUTE_CHOICES.map(([key, label, end]) => html`
          <li><button class="info-person" type="button" data-mute-for=${key} @click=${() => { muting = null; void setMuted(c, true, end(deps.now())); }}>${label}</button></li>`)}</ul>
      </dialog>`;
  };

  /**
   * A conversation's own colour and background, for everyone in it: two tabs, each with "each person's own" first, then Save. The
   * dots and tiles are the same ones Settings shows. On a phone it is a sheet from the bottom, like the other dialogs.
   */
  const lookView = () => {
    const l = looking;
    if (l === null) return nothing;
    const close = () => dismissDialog(root.querySelector('[data-look-panel]'), () => { looking = null; update(); });
    const save = async () => {
      l.busy = true; l.error = null; update();
      const result = l.scope === 'me' ? await api.setMyLook(l.id, l.palette, l.pattern) : await api.setLook(l.id, l.palette, l.pattern);
      if (!result.ok) { l.busy = false; l.error = result; update(); return; }
      const c = chat.chats()?.find((x) => x.id === l.id);
      if (c !== undefined) { if (l.scope === 'me') { c.myPalette = l.palette; c.myPattern = l.pattern; } else { c.palette = l.palette; c.pattern = l.pattern; } }
      close();
    };
    return html`
      <dialog class="pcard look" aria-labelledby="look-title" aria-describedby="look-note" data-look-panel data-modal @close=${close} @click=${outside(close)}
        @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
        <div class="pcard-head look-head"><h2 id="look-title">${say.chat.look}</h2><button class="ib" type="button" aria-label=${say.common.close} @click=${close}>${icons.close()}</button></div>
        ${segmented({ name: 'look-scope', label: say.chat.lookScope, value: l.scope, options: [['me', say.chat.lookOnlyMe], ['all', say.chat.lookEveryone]],
          onChange: (scope) => { Object.assign(l, { scope }, lookOf(chat.chats()?.find((x) => x.id === l.id), scope)); update(); } })}
        <p class="hint" id="look-note">${l.scope === 'me' ? say.chat.lookNoteMe : say.chat.lookNote}</p>
        ${lookPicker({ tab: l.tab, onTab: (tab) => { l.tab = tab; update(); }, palette: l.palette as Palette | null, pattern: l.pattern as Pattern | null, each: true, eachLabel: l.scope === 'me' ? say.chat.lookFollow : undefined,
          onPalette: (chosen) => { l.palette = chosen; update(); }, onPattern: (chosen) => { l.pattern = chosen; update(); } })}
        ${errorBox(l.error)}
        <button class="btn" type="button" data-look-save ?disabled=${l.busy} @click=${() => void save()}>${say.chat.lookSave}</button>
      </dialog>`;
  };

  /** The question before an app file is saved. "Không" is the easy answer; "Vẫn tải" saves it as the card's link would have. */
  const appFileView = () => {
    const a = appFile;
    if (a === null) return nothing;
    const close = () => dismissDialog(root.querySelector('[data-app-file-panel]'), () => { appFile = null; update(); });
    const save = () => {
      const link = document.createElement('a');
      link.href = `/api/attachments/${a.id}`;
      link.download = a.name;
      link.click();
      close();
    };
    return html`
      <dialog class="pcard appq" aria-labelledby="appfile-q" aria-describedby="appfile-note" data-app-file-panel data-modal @close=${close}
        @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
        <h2 id="appfile-q">${say.chat.appFileQ}</h2>
        <p id="appfile-note" class="hint">${say.chat.appFileNote}</p>
        <p class="hint"><b>${a.name}</b></p>
        <div class="pcard-actions">
          <button class="btn secondary" type="button" data-app-file-no @click=${close}>${say.common.no}</button>
          <button class="btn secondary danger-text" type="button" data-app-file-yes @click=${save}>${say.chat.appFileYes}</button>
        </div>
      </dialog>`;
  };

  /** Shows the new state at once, and puts it back with the reason if the server says no. */
  async function setMuted(c: Conversation, muted: boolean, until: Date | null): Promise<void> {
    const before = { muted: c.muted, mutedUntil: c.mutedUntil };
    c.muted = muted;
    c.mutedUntil = until?.toISOString() ?? null;
    update();
    const result = await api.setMute(c.id, muted, until?.toISOString());
    if (result.ok) return;
    Object.assign(c, before);
    fail(result);
  }

  return {
    bell: onBell,
    look(c: Conversation): void { looking = { id: c.id, scope: 'me', tab: 'colour', ...lookOf(c, 'me'), busy: false, error: null }; update(); },
    askAppFile(a: Attachment): void { appFile = a; update(); },
    muteView,
    lookView,
    appFileView,
  };
}
