import { nothing } from 'lit-html';
import type { FoundPack } from '../api.js';
import * as icons from '../view/icons.js';
import { inLit } from '../view/inlit.js';
import { ErrorBox } from '../view/ui.js';
import { dismissDialog } from '../motion.js';
import { say } from '../say.js';
import { stickerUrl } from '../stickers.js';
import { outside } from '../ui.js';
import type { Failure } from '../api.js';
import type { Page } from './page.js';

/** What the pack sheet needs from the page around it. */
export interface StickerPackContext {
  /** Sends a sticker of the pack (one in the person's picker) to the conversation the message is in. */
  send(conversation: string, code: string): void;
  /** Goes to editing one of the person's own packs. */
  edit(pack: string): void;
}

/**
 * A sticker in a message is a way to its pack: a tap opens the pack (its name, who made it, its stickers) with "Lưu bộ này" or "Bỏ lưu",
 * or "Sửa bộ này" for the person's own. The server shows the pack only to someone who can see that message. A sticker whose picture is
 * gone (the owner removed its pack) says so where the picture was.
 */
export function createStickerPack(page: Page, chat: StickerPackContext) {
  const { root, api, update } = page;
  let sheet: { sticker: string; message: string; conversation: string; pack: FoundPack | null; error: Failure | 'gone' | null; busy: boolean } | null = null;
  /** The codes whose picture was not there to draw (the owner removed its pack). */
  const removed = new Set<string>();

  const close = () => dismissDialog(root.querySelector('[data-pack-sheet]'), () => { sheet = null; update(); });

  async function open(code: string, message: string, conversation: string): Promise<void> {
    sheet = { sticker: code.slice(2), message, conversation, pack: null, error: null, busy: false };
    update();
    const result = await api.packOfSticker(code.slice(2), message);
    if (sheet === null || sheet.message !== message) return;
    if (result.ok) sheet.pack = result.data; else sheet.error = result.status === 404 ? 'gone' : result;
    update();
  }

  async function toggleSaved(): Promise<void> {
    if (sheet === null || sheet.pack === null || sheet.busy) return;
    const s = sheet; const pack = s.pack!;
    s.busy = true; update();
    const result = pack.saved ? await api.unsaveStickerPack(pack.id) : await api.saveStickerPack(pack.id, s.sticker, s.message);
    s.busy = false;
    if (result.ok) pack.saved = !pack.saved; else s.error = result;
    update();
  }

  const sheetView = () => {
    if (sheet === null) return null;
    const s = sheet; const p = s.pack;
    const known = p !== null;
    const tile = (code: string) => <button key={code} class="stk-pick" type="button" data-send-sticker={code} disabled={!known || !(p.mine || p.saved || p.standard)}
      aria-label={say.chat.sendSticker('')} onClick={() => { chat.send(s.conversation, code); close(); }}><img src={stickerUrl(code)} alt="" loading="lazy" width="56" height="56" draggable={false} /></button>;
    return (
      <dialog class="pcard pack-sheet" aria-labelledby="pack-sheet-name" data-pack-sheet="" data-modal="" onClose={close} onClick={outside(close)}>
        <div class="pcard-head"><button class="ib" type="button" data-pack-close="" aria-label={say.common.close} onClick={close}>{icons.close()}</button></div>
        {s.error === 'gone' ? <p class="hint" data-pack-gone="">{say.stickers.gone}</p> : (
          <>
            <div class="pcard-top"><h2 id="pack-sheet-name">{p?.name ?? '…'}</h2>
              <small data-pack-by="">{p === null ? '' : p.mine ? say.stickers.byYou(p.stickers.length) : say.stickers.byMaker(p.maker ?? '…', p.stickers.length)}</small></div>
            {typeof s.error === 'object' && s.error !== null ? <ErrorBox failure={s.error} /> : null}
            {p === null ? null : (
              <>
                <div class="stk-grid" data-pack-stickers="">{p.stickers.map((x) => tile(x.code))}</div>
                {p.saved && !p.mine ? <p class="hint" data-pack-saved-note="">{say.stickers.savedNote}</p> : null}
                <div class="pcard-actions">{p.mine
                  ? <button class="btn secondary" type="button" data-pack-edit="" onClick={() => { const id = p.id; close(); chat.edit(id); }}>{say.stickers.edit}</button>
                  : <button class={`btn ${p.saved ? 'secondary' : ''}`} type="button" data-pack-save="" disabled={s.busy} onClick={() => void toggleSaved()}>{p.saved ? say.stickers.unsave : say.stickers.save}</button>}</div>
              </>)}
          </>)}
      </dialog>
    );
  };
  const view = () => sheet === null ? nothing : inLit(sheetView);

  return {
    open: (code: string, message: string, conversation: string) => void open(code, message, conversation),
    view,
    /** A sticker's picture was not there: say so where it was. */
    gone: (code: string): boolean => removed.has(code),
    markGone: (code: string): void => { if (!removed.has(code)) { removed.add(code); update(); } },
  };
}
