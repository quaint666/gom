import type { User } from '../api.js';
import { showsNothing } from '../blank.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { rememberSticker } from '../stickers.js';
import * as icons from '../view/icons.js';
import type { createMentions } from './mentions.js';
import type { Shown } from './model.js';
import type { Page } from './page.js';
import type { createPicker } from './picker.js';
import type { Thread } from './store.js';
import type { createTray } from './tray.js';
import type { createTyping } from './typing.js';
import type { createVoiceBar } from './voicebar.js';
import { isApple } from '../push.js';

/**
 * What the picture chooser asks for (MED-28). An iPhone hands over a HEIC photo as JPEG when HEIC is not asked for. A Linux file
 * chooser makes its filter from the list and leaves out files whose type the computer does not know, so those are named by their
 * endings. The Android app's chooser takes only a list's first type.
 */
const pickable = (nav: Navigator): string => isApple(nav) ? 'image/jpeg,image/png,image/gif,image/webp,video/*'
  : /Linux/.test(nav.userAgent) && !/Android/.test(nav.userAgent) ? 'image/*,video/*,.heic,.heif,.avif,.tif,.tiff,.mov,.m4v,.mkv,.webm,.3gp'
  : 'image/*,video/*';

/** How long the microphone ignores a tap after the send button was in its place. */
const MIC_AFTER_SEND_MS = 500;

/** What the composer needs from the page around it. */
export interface ComposerContext {
  me(): User | null;
  openId(): string | null;
  /** An encrypted conversation: only what was sent sealed is edited there. */
  sealedOnly(conversation: string): boolean;
  /** Only what was sent sealed can be changed there (E2E-41). */
  sealedChanges(conversation: string): boolean;
  /** A verified person's changed key waits there: nothing is sent (E2E-59). */
  blocked(conversation: string): boolean;
  thread(conversation: string): Thread;
  /** A member's name, as a mention of them is written. */
  memberName(conversation: string, userId: string): string | undefined;
  closeMenu(): void;
  /** Shows why a change did not take, or clears what was shown. */
  error(failure: Parameters<Page['fail']>[0] | null): void;
  /** Keeps the words for a reload. */
  keep(conversation: string, words: string): void;
  /** The words so kept. */
  kept(conversation: string): string;
  post(conversation: string, what: Parameters<ReturnType<typeof import('./outbox.js').createOutbox>['post']>[1]): Promise<void>;
  quoted(reply: NonNullable<Thread['replying']>): string;
  mentions: ReturnType<typeof createMentions>;
  picker: ReturnType<typeof createPicker>;
  tray: ReturnType<typeof createTray>;
  typing: ReturnType<typeof createTyping>;
  voice: ReturnType<typeof createVoiceBar>;
}

/**
 * Below the thread, where a message is written: what is being changed or answered, the files chosen, and the field with its buttons (or
 * the recording's bar), with what sends, changes and answers.
 */
export function createComposer(page: Page, chat: ComposerContext) {
  const { root, api, deps, update } = page;
  const { mentions, picker, tray, typing, voice } = chat;

  /** The "+" beside the message field: its two choices, pictures and videos or a file, in a small menu. */
  const attachOpen = page.held(false);
  const closeAttach = (): void => { attachOpen.value = false; };

  const field = (): HTMLTextAreaElement | null => root.querySelector<HTMLTextAreaElement>('.composer textarea');

  /** The send and "+" buttons take no focus: a phone would close its keyboard. */
  const keepFocus = (e: Event) => e.preventDefault();

  /** The microphone takes the send button's place as the words go; for a moment a tap there is the send's second tap, not a recording. */
  let micHeld: number | null = null;
  function holdMic(): void {
    if (deps.recordVoice === undefined) return;
    if (micHeld !== null) deps.timer.clear(micHeld);
    micHeld = deps.timer.set(() => { micHeld = null; }, MIC_AFTER_SEND_MS);
  }

  /** The words in the message field, kept for a reload too; not while they are a sent message's being changed. */
  function setDraft(id: string, text: string): void {
    const t = chat.thread(id);
    t.draft = text;
    if (t.editing === null) chat.keep(id, text);
  }

  function onDraft(e: Event): void {
    const written = e.target as HTMLTextAreaElement;
    const id = chat.openId();
    if (id === null) return;
    const wasEmpty = chat.thread(id).draft.trim() === '';
    setDraft(id, written.value);
    if (written.value.trim() !== '' && chat.thread(id).editing === null) typing.say(id);
    mentions.watch(written);
    if (wasEmpty !== (written.value.trim() === '') && deps.recordVoice !== undefined) update();   // the send button and the microphone trade places
  }

  /** The change to a sent message is over, however it ended: the draft it took the place of is back in the field. */
  function endEdit(id: string): void {
    const t = chat.thread(id);
    t.editing = null;
    t.draft = chat.kept(id);
    mentions.restore(id);
  }

  /** Lets go of the change or the answer being written (its ✕, or Escape). A change's words go with it; an answer's stay. */
  function cancelAnswering(id: string): void {
    const t = chat.thread(id);
    if (t.editing !== null) endEdit(id);
    else t.replying = null;
    update();
  }

  function onKey(e: KeyboardEvent): void {
    if (mentions.onKey(e)) return;
    const id = chat.openId();
    if (id === null) return;
    if (e.key === 'Escape' && !e.isComposing) {
      const t = chat.thread(id);
      if (t.editing !== null || t.replying !== null) { e.preventDefault(); cancelAnswering(id); }
      return;
    }
    // Up in an empty field, on a keyboard: change the last thing you wrote.
    if (e.key === 'ArrowUp' && !e.shiftKey && !deps.coarsePointer()) {
      const t = chat.thread(id);
      const last = t.draft === '' && t.editing === null ? [...t.messages].reverse().find((m) => !m.notice && m.sender.id === chat.me()?.id) : undefined;
      if (last !== undefined && last.deleted !== true && !last.sticker && last.body !== '' && (!chat.sealedChanges(id) || last.sealed)) { e.preventDefault(); startEdit(last); }
      return;
    }
    // Enter sends on a keyboard; Shift+Enter is a new line; a word still being composed (Telex, VNI) must not be cut off.
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || deps.coarsePointer()) return;
    e.preventDefault();
    void send(id);
  }

  /** Puts the words of one of your messages in the composer; sending then changes that message instead of making a new one. */
  function startEdit(m: Shown): void {
    chat.closeMenu();
    const t = chat.thread(m.conversationId);
    t.editing = { id: m.id };
    t.replying = null;
    t.draft = m.body;
    const known = new Map<string, string>();
    for (const who of m.mentions ?? []) {
      const me = chat.me();
      const name = who === me?.id ? me.displayName : chat.memberName(m.conversationId, who);
      if (name !== undefined) known.set(who, name);
    }
    mentions.change(m.conversationId, known);
    page.flush();
    field()?.focus();
  }

  async function saveEdit(id: string): Promise<void> {
    const t = chat.thread(id);
    const body = t.draft.trim();
    if (t.editing === null || showsNothing(body)) return;
    const target = t.editing.id;
    const mentioned = mentions.ids(id, body);
    const result = mentioned.length > 0 ? await api.edit(id, target, body, mentioned) : await api.edit(id, target, body);
    if (!result.ok) { chat.error(result); return; }   // what was typed stays, so it can be tried again
    chat.error(null);
    endEdit(id);
    update();
  }

  /** The next message will answer this one: shown above the composer until sent or cancelled. */
  function startReply(m: Shown): void {
    chat.closeMenu();
    const t = chat.thread(m.conversationId);
    const body = [...m.body];
    const most = limits().quoteChars;
    t.replying = { id: m.id, sender: m.sender, snippet: body.length > most ? body.slice(0, most).join('') : m.body, ...(m.sticker ? { sticker: m.sticker } : {}),
      ...(m.attachments?.length ? { attachment: m.attachments[0]!.kind } : {}) };
    page.flush();
    field()?.focus();
  }

  async function send(id: string): Promise<void> {
    const t = chat.thread(id);
    if (t.editing !== null) { await saveEdit(id); return; }
    if (chat.blocked(id)) return;   // what was typed stays in the field (E2E-59)
    const body = showsNothing(t.draft) ? '' : t.draft.trim();
    const ready = t.tray.filter((i) => i.state === 'done' && i.attachment !== undefined).map((i) => i.attachment!);
    if ((body === '' && ready.length === 0) || chat.me() === null) return;
    if (t.tray.some((i) => i.state !== 'done')) return;   // still going up, or failed: remove or retry it first
    const mentioned = mentions.ids(id, body);
    mentions.forget(id);
    setDraft(id, '');
    t.tray = [];
    await chat.post(id, { body, ...(ready.length > 0 ? { attachments: ready } : {}), ...(mentioned.length > 0 ? { mentions: mentioned } : {}) });
  }

  /** Sends a sticker at once (as the answer, if one is being written). Like words, it waits behind anything still on its way. */
  async function sendSticker(id: string, code: string): Promise<void> {
    if (chat.me() === null || chat.thread(id).editing !== null || chat.blocked(id)) return;
    rememberSticker(code);
    await chat.post(id, { body: '', sticker: code });
  }

  function view(id: string) {
    const t = chat.thread(id);
    const recording = voice.current();
    const me = chat.me();
    return (
      <>
        {t.editing === null ? null : (
          <div key="editbar" class="replybar" data-editbar="">
            <div class="rb-text"><b>{say.chat.editing}</b></div>
            <button class="ib" type="button" data-cancel-edit="" aria-label={say.chat.cancelEdit} onClick={() => cancelAnswering(id)}>{icons.close()}</button>
          </div>)}
        {t.replying === null ? null : (
          <div key="replybar" class="replybar" data-replybar="">
            <div class="rb-text"><b>{say.chat.replyingTo(t.replying.sender?.id === me?.id ? say.chat.yourself : t.replying.sender?.displayName ?? '')}</b><span>{t.replying.sticker ? say.common.sticker : chat.quoted(t.replying)}</span></div>
            <button class="ib" type="button" data-cancel-reply="" aria-label={say.chat.cancelReply} onClick={() => cancelAnswering(id)}>{icons.close()}</button>
          </div>)}
        {tray.view(t)}
        {recording !== null && recording.conversation === id ? voice.bar(recording) : (
          <form key="composer" class="composer" onSubmit={(e) => { e.preventDefault(); holdMic(); void send(id); }}>
            {t.editing === null ? (
              <>
                <button class="ib attach" type="button" data-plus="" aria-label={say.chat.plus} aria-haspopup="menu" aria-expanded={attachOpen.value ? 'true' : 'false'}
                  onMouseDown={keepFocus} onClick={() => { picker.close(); attachOpen.value = !attachOpen.value; }}>{icons.plus()}</button>
                {attachOpen.value ? (
                  <>
                    <div class="scrim" data-attach-scrim="" onClick={closeAttach} />
                    <div class="attach-menu" role="menu" aria-label={say.chat.plus} onKeyDown={(e) => { if (e.key === 'Escape') closeAttach(); }}>
                      <button class="mi" type="button" role="menuitem" data-gallery="" onClick={() => { closeAttach(); root.querySelector<HTMLInputElement>('input[name="gallery"]')?.click(); }}>{icons.image()}<span>{say.chat.picturesAndVideos}</span></button>
                      <button class="mi" type="button" role="menuitem" data-attach="" onClick={() => { closeAttach(); root.querySelector<HTMLInputElement>('input[name="files"]')?.click(); }}>{icons.attach()}<span>{say.chat.attach}</span></button>
                    </div>
                  </>) : null}
                <input class="file-input" type="file" name="gallery" accept={pickable(navigator)} multiple tabIndex={-1} aria-hidden="true"
                  onChange={(e) => { const input = e.currentTarget; tray.add(id, [...(input.files ?? [])]); input.value = ''; }} />
                <input class="file-input" type="file" name="files" multiple tabIndex={-1} aria-hidden="true"
                  onChange={(e) => { const input = e.currentTarget; tray.add(id, [...(input.files ?? [])]); input.value = ''; }} />
              </>) : null}
            <div key="field" class="field">
              <textarea name="message" rows={1} data-kept="" aria-label={say.chat.typeMessage} placeholder={say.chat.typeMessage} autocomplete="off" enterkeyhint="enter"
                value={t.draft} onInput={onDraft} onKeyDown={onKey} onClick={(e) => mentions.watch(e.currentTarget)}
                onKeyUp={(e) => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') mentions.watch(e.currentTarget); }} onPaste={(e) => tray.paste(e)}
                onFocus={() => { if (picker.isOpen()) { picker.close(); } }} />
              {t.editing === null ? picker.button() : null}
            </div>
            {voice.offered(t) ? <button key="voice" class="send" type="button" data-voice="" aria-label={say.chat.recordVoice} onClick={() => { picker.close(); if (micHeld === null) void voice.start(id); }}>{icons.mic()}</button>
              : <button key="send" class="send" type="submit" aria-label={say.chat.send} onMouseDown={keepFocus} disabled={t.tray.some((i) => i.state !== 'done')}>{icons.send()}</button>}
          </form>)}
        {t.editing === null ? picker.panel(id) : null}
      </>
    );
  }

  return { view, setDraft, startEdit, endEdit, startReply, sendSticker };
}
