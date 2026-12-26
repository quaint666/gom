import type { Attachment, Conversation, Failure } from '../api.js';
import { isSealed } from './picture.js';
import { saveSealed } from './sealedmedia.js';
import * as icons from '../view/icons.js';
import { LookPicker, type LookTab } from '../view/lookpicker.js';
import { ErrorBox, Question, Segmented } from '../view/ui.js';
import { dismissDialog } from '../motion.js';
import { say } from '../say.js';
import type { Palette, Pattern } from '../theme.js';
import { outside } from '../ui.js';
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
  const { root, api, deps, fail } = page;
  /** The conversation whose "for how long" choices are open, when its bell was tapped to mute it. */
  const muting$ = page.held<string | null>(null);

  /** The colour and background being chosen for a conversation (null: each person's own), from its info panel. */
  const looking$ = page.held<{ id: string; scope: 'me' | 'all'; tab: LookTab; palette: string | null; pattern: string | null; busy: boolean; error: Failure | null } | null>(null);
  /** What a scope starts from: your own choice for you alone, or the shared one (null: follow the other: shared for you, each person's own for all). */
  const lookOf = (c: Conversation | undefined, scope: 'me' | 'all'): { palette: string | null; pattern: string | null } =>
    scope === 'me' ? { palette: c?.myPalette ?? null, pattern: c?.myPattern ?? null } : { palette: c?.palette ?? null, pattern: c?.pattern ?? null };

  /** An app file whose card was tapped: asked about before it is saved. */
  const appFile$ = page.held<Attachment | null>(null);

  /** The bell: one tap turns a muted conversation back on; otherwise it asks for how long. */
  function onBell(c: Conversation): void {
    if (chat.isMuted(c)) void setMuted(c, false, null);
    else { muting$.value = c.id; }
  }

  const muteView = () => {
    const c = muting$.value === null ? undefined : chat.chats()?.find((x) => x.id === muting$.value);
    if (c === undefined) return null;
    const close = () => dismissDialog(root.querySelector('[data-mute-panel]'), () => { muting$.value = null; });
    return (
      <dialog class="pcard mutes" aria-labelledby="mute-title" data-mute-panel="" data-modal="" onClose={close} onClick={outside(close)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
        <div class="pcard-head"><h2 id="mute-title">{say.common.mute}</h2><button class="ib" type="button" aria-label={say.common.close} onClick={close}>{icons.close()}</button></div>
        <ul class="info-list">{MUTE_CHOICES.map(([key, label, end]) => (
          <li key={key}><button class="info-person" type="button" data-mute-for={key} onClick={() => { muting$.value = null; void setMuted(c, true, end(deps.now())); }}>{label}</button></li>))}</ul>
      </dialog>
    );
  };

  /**
   * A conversation's own colour and background, for everyone in it: two tabs, each with "each person's own" first, then Save. The
   * dots and tiles are the same ones Settings shows. On a phone it is a sheet from the bottom, like the other dialogs.
   */
  const lookView = () => {
    const l = looking$.value;
    if (l === null) return null;
    const close = () => dismissDialog(root.querySelector('[data-look-panel]'), () => { looking$.value = null; });
    const save = async () => {
      l.busy = true; l.error = null;
      const result = l.scope === 'me' ? await api.setMyLook(l.id, l.palette, l.pattern) : await api.setLook(l.id, l.palette, l.pattern);
      if (!result.ok) { l.busy = false; l.error = result; return; }
      const c = chat.chats()?.find((x) => x.id === l.id);
      if (c !== undefined) { if (l.scope === 'me') { c.myPalette = l.palette; c.myPattern = l.pattern; } else { c.palette = l.palette; c.pattern = l.pattern; } }
      close();
    };
    return (
      <dialog class="pcard look" aria-labelledby="look-title" aria-describedby="look-note" data-look-panel="" data-modal="" onClose={close} onClick={outside(close)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
        <div class="pcard-head look-head"><h2 id="look-title">{say.chat.look}</h2><button class="ib" type="button" aria-label={say.common.close} onClick={close}>{icons.close()}</button></div>
        <Segmented<'me' | 'all'> name="look-scope" label={say.chat.lookScope} value={l.scope} options={[['me', say.chat.lookOnlyMe], ['all', say.chat.lookEveryone]]}
          onChange={(scope) => { Object.assign(l, { scope }, lookOf(chat.chats()?.find((x) => x.id === l.id), scope)); }} />
        <p class="hint" id="look-note">{l.scope === 'me' ? say.chat.lookNoteMe : say.chat.lookNote}</p>
        <LookPicker tab={l.tab} onTab={(tab) => { l.tab = tab; }} palette={l.palette as Palette | null} pattern={l.pattern as Pattern | null} each={true}
          {...(l.scope === 'me' ? { eachLabel: say.chat.lookFollow } : {})} onPalette={(chosen) => { l.palette = chosen; }} onPattern={(chosen) => { l.pattern = chosen; }} />
        <ErrorBox failure={l.error} />
        <button class="btn" type="button" data-look-save="" disabled={l.busy} onClick={() => void save()}>{say.chat.lookSave}</button>
      </dialog>
    );
  };

  /** The question before an app file is saved, in the one shape of Gom's questions. "Không" is the easy answer; "Vẫn tải" saves it as the card's link would have. */
  const appFileView = () => {
    const a = appFile$.value;
    if (a === null) return null;
    const close = () => dismissDialog(root.querySelector('[data-question]'), () => { appFile$.value = null; });
    const save = () => {
      if (isSealed(a) && page.deps.files !== undefined) { void saveSealed(page.deps.files, a); close(); return; }
      const link = document.createElement('a');
      link.href = `/api/attachments/${a.id}`;
      link.download = a.name;
      link.click();
      close();
    };
    return <Question title={say.chat.appFileQ} thing={<b>{a.name}</b>} effect={say.chat.appFileNote} act={say.chat.appFileYes} onYes={save} onNo={close} />;
  };

  /** Shows the new state at once, and puts it back with the reason if the server says no. */
  async function setMuted(c: Conversation, muted: boolean, until: Date | null): Promise<void> {
    const before = { muted: c.muted, mutedUntil: c.mutedUntil };
    c.muted = muted;
    c.mutedUntil = until?.toISOString() ?? null;
    const result = await api.setMute(c.id, muted, until?.toISOString());
    if (result.ok) return;
    Object.assign(c, before);
    fail(result);
  }

  return {
    bell: onBell,
    look(c: Conversation): void { looking$.value = { id: c.id, scope: 'me', tab: 'colour', ...lookOf(c, 'me'), busy: false, error: null }; },
    askAppFile(a: Attachment): void { appFile$.value = a; },
    muteView,
    lookView,
    appFileView,
  };
}
