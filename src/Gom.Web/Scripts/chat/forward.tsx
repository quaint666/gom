import type { Attachment, Conversation, User } from '../api.js';
import { takeShareFiles, type AppShare } from '../app.js';
import * as icons from '../view/icons.js';
import { Question } from '../view/ui.js';
import { ChatAvatar } from './chatlist.js';
import { limits } from '../limits.js';
import { dismissDialog } from '../motion.js';
import { say } from '../say.js';
import { matches } from '../search.js';
import { stickerName, stickerUrl } from '../stickers.js';
import { clip, errorText } from '../text.js';
import { CLIP } from './model.js';
import type { Page } from './page.js';
import { addPending, type Thread } from './store.js';

/** How many conversations one message may be passed on to at once: with a note that is twice as many sends, inside the server's burst of 20. */
const FORWARD_MAX = 5;

/** What passing on needs from the page around it. */
export interface ForwardContext {
  me(): User | null;
  openId(): string | null;
  /** Whether the server cannot read this conversation (end to end encrypted). */
  encrypted(conversation: string): boolean;
  /** Whether what is sent there is sealed: an encrypted conversation, or a group whose first send makes its keys. */
  seals(conversation: string): boolean;
  /** The conversations in view, and every one the server listed (hidden ones too). */
  shownChats(): Conversation[];
  chats(): Conversation[];
  hiddenMatches(words: string): Conversation[];
  title(conversation: string): string;
  thread(conversation: string): Thread;
  /** Writes a queued message down until it has gone. */
  hold(conversation: string, clientId: string): void;
  discard(conversation: string, clientId: string): void;
  flush(conversation: string): Promise<void>;
  open(conversation: string): void;
  setDraft(conversation: string, text: string): void;
  addFiles(conversation: string, files: File[]): void;
  closeMenu(): void;
  note(words: string): void;
  signIn(): void;
}

/** Passing a message on to other conversations, and putting what another app shared into one. */
export function createForward(page: Page, chat: ForwardContext) {
  const { root, api, deps, update } = page;
  type Passed = { kind: 'sent' | 'queued' } | { kind: 'failed'; why: string } | { kind: 'signed-out' };
  /** What is being passed on and the conversation it is from, while the person picks where to (at most FORWARD_MAX), with the search over the list and a note to send after it; `asking` while they are being warned (E2E-76). */
  const forwarding$ = page.held<{ from: string | null; asking: boolean; body: string; attachments: Attachment[]; sticker: string | null; picked: string[]; q: string; note: string; busy: boolean } | null>(null);

  /** What another app shared into Gom, while the person picks the conversation for it (one only), with the search over the list. */
  const sharing$ = page.held<{ share: AppShare; q: string; busy: boolean } | null>(null);

  /**
   * Where to pass a message on: a dialog with your conversations (newest first, narrowed by what is typed), up to FORWARD_MAX ticked,
   * and a note that is sent after it. It goes as a new message from you, with nothing saying who wrote it first.
   */
  const forwardPanel = (f: NonNullable<typeof forwarding$.value>) => {
    const shown = chat.shownChats().filter((c) => (c.kind !== 'announce' || chat.me()?.isOwner === true) && matches(c.title ?? '', f.q));
    // A hidden one ticked stays in view after the search is cleared, so what is ticked is always seen.
    const found = chat.chats().filter((c) => c.hidden === true && (chat.hiddenMatches(f.q).includes(c) || f.picked.includes(c.id)));
    const full = f.picked.length >= FORWARD_MAX;
    const pictures = f.attachments.filter((a) => a.kind === 'image').length;
    const files = f.attachments.length - pictures;
    const what = [pictures > 0 ? say.chat.pictureCount(pictures) : '', files > 0 ? say.chat.fileCount(files) : ''].filter((x) => x !== '').join(', ');
    const cancel = () => { if (!f.busy) dismissDialog(root.querySelector('[data-forward-panel]'), () => { forwarding$.value = null; }); };
    const pickRow = (c: Conversation) => {
      const on = f.picked.includes(c.id);
      return <li key={c.id}><label class="fwd-row">
        <input type="checkbox" data-forward-pick={c.id} checked={on} disabled={f.busy || (!on && full)}
          onChange={(e) => { const yes = e.currentTarget.checked; f.picked = yes ? [...f.picked.filter((x) => x !== c.id), c.id] : f.picked.filter((x) => x !== c.id); }} />
        <ChatAvatar c={c} /><span>{c.title ?? '…'}</span></label></li>;
    };
    return (
      <dialog class="fwd" aria-labelledby="fwd-title" data-forward-panel="" data-modal="" onClose={cancel}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cancel(); } }}>
        <header class="fwd-head"><h2 id="fwd-title">{say.chat.forward}</h2>
          <button class="ib" type="button" data-close-forward="" aria-label={say.common.close} onClick={cancel}>{icons.close()}</button></header>
        <div class="fwd-what">
          {f.sticker === null ? null : <img class="fw-stk" src={stickerUrl(f.sticker)} alt={say.common.stickerNamed(stickerName(f.sticker))} width="64" height="64" />}
          {f.body === '' ? null : <p class="fw-text">{clip(f.body, CLIP.forward)}</p>}
          {what === '' ? null : <p class="hint">{what}</p>}
        </div>
        <div class="searchfield input">{icons.search()}
          <input type="search" aria-label={say.common.searchChats} placeholder={say.common.search} autocomplete="off" maxlength={limits().nameChars} data-forward-search=""
            value={f.q} onInput={(e) => { f.q = e.currentTarget.value; }} /></div>
        {shown.length === 0 && found.length === 0 ? <p class="hint" data-forward-none="">{say.chat.noChatsFound}</p> : (
          <div class="fwd-list">
            {shown.length === 0 ? null : <ul key="shown" class="rows">{shown.map(pickRow)}</ul>}
            {found.length === 0 ? null : <><h3 class="hidden-label" data-hidden-label="">{say.chat.hiddenLabel}</h3><ul class="rows" data-hidden-list="">{found.map(pickRow)}</ul></>}
          </div>)}
        {full ? <p class="hint" data-forward-full="">{say.chat.forwardMax(FORWARD_MAX)}</p> : null}
        <textarea class="fwd-note" rows={2} aria-label={say.chat.forwardNote} placeholder={say.chat.forwardNotePlaceholder} maxlength={limits().messageChars} data-forward-note=""
          value={f.note} onInput={(e) => { f.note = e.currentTarget.value; }} />
        <footer class="fwd-foot">
          <button class="btn secondary" type="button" data-cancel-forward="" disabled={f.busy} onClick={cancel}>{say.common.cancel}</button>
          <button class="btn" type="button" data-forward-send="" disabled={f.busy || f.picked.length === 0} onClick={() => void sendForward()}>
            {say.chat.forward}{f.picked.length > 0 ? ` (${f.picked.length})` : ''}</button>
        </footer>
      </dialog>
    );
  };

  /** The picked conversations the server can read, when what is being passed on comes from one it cannot. */
  const readableTargets = (f: NonNullable<typeof forwarding$.value>): string[] =>
    f.from !== null && chat.encrypted(f.from) ? f.picked.filter((id) => !chat.seals(id)) : [];

  /** Asked before anything leaves an encrypted chat for one that is not (E2E-76). "Huỷ" goes back to the list, with what was ticked. */
  const readableWarning = (f: NonNullable<typeof forwarding$.value>) => {
    const targets = readableTargets(f);
    return <Question title={say.chat.forwardReadableQ} thing={<b>{targets.map((id) => chat.title(id)).join(', ')}</b>} effect={say.chat.forwardReadable(targets.length)}
      act={say.chat.forward} stay={say.common.cancel} onYes={() => { f.asking = false; void sendForward(true); }} onNo={() => { f.asking = false; }} />;
  };

  /**
   * Where to put what another app shared: your conversations (newest first, narrowed by what is typed). One tap opens it with the
   * words in its message field and the files in its tray; nothing is sent until the person sends it.
   */
  const sharePanel = (s: NonNullable<typeof sharing$.value>) => {
    const shown = chat.shownChats().filter((c) => (c.kind !== 'announce' || chat.me()?.isOwner === true) && matches(c.title ?? '', s.q));
    const pictures = s.share.files.filter((f) => f.type.startsWith('image/')).length;
    const files = s.share.files.length - pictures;
    const what = [pictures > 0 ? say.chat.pictureCount(pictures) : '', files > 0 ? say.chat.fileCount(files) : ''].filter((x) => x !== '').join(', ');
    const cancel = () => { if (!s.busy) dismissDialog(root.querySelector('[data-share-panel]'), () => { sharing$.value = null; deps.shares?.done(); }); };
    return (
      <dialog class="fwd" aria-labelledby="share-title" data-share-panel="" data-modal="" onClose={cancel}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cancel(); } }}>
        <header class="fwd-head"><h2 id="share-title">{say.chat.shareTitle}</h2>
          <button class="ib" type="button" data-close-share="" aria-label={say.common.close} onClick={cancel}>{icons.close()}</button></header>
        <div class="fwd-what">
          {s.share.text.trim() === '' ? null : <p class="fw-text">{clip(s.share.text, CLIP.forward)}</p>}
          {what === '' ? null : <p class="hint">{what}</p>}
        </div>
        <div class="searchfield input">{icons.search()}
          <input type="search" aria-label={say.common.searchChats} placeholder={say.common.search} autocomplete="off" maxlength={limits().nameChars} data-share-search=""
            value={s.q} onInput={(e) => { s.q = e.currentTarget.value; }} /></div>
        {shown.length === 0 ? <p class="hint" data-share-none="">{say.chat.noChatsFound}</p> : (
          <div class="fwd-list"><ul class="rows">{shown.map((c) => <li key={c.id}>
            <button class="fwd-row" type="button" data-share-pick={c.id} disabled={s.busy} onClick={() => void shareInto(c.id)}><ChatAvatar c={c} /><span>{c.title ?? '…'}</span></button></li>)}</ul></div>)}
        <footer class="fwd-foot">
          <button class="btn secondary" type="button" data-cancel-share="" disabled={s.busy} onClick={cancel}>{say.common.cancel}</button>
        </footer>
      </dialog>
    );
  };

  /** Opens the dialog for passing on these words, pictures and files, or a sticker (a whole message, or one picture from the viewer). */
  function startForward(body: string, attachments: Attachment[], sticker: string | null = null): void {
    chat.closeMenu();
    forwarding$.value = { from: chat.openId(), asking: false, body, attachments, sticker, picked: [], q: '', note: '', busy: false };
    page.flush();
    root.querySelector<HTMLInputElement>('[data-forward-search]')?.focus();
  }

  /** Passes it on to each ticked conversation in turn, then says in one line how that went. */
  async function sendForward(warned = false): Promise<void> {
    const f = forwarding$.value;
    if (f === null || f.busy || f.picked.length === 0 || chat.me() === null) return;
    if (!warned && readableTargets(f).length > 0) { f.asking = true; return; }
    f.busy = true;
    chat.note(f.attachments.length > 0 ? say.chat.forwarding : '');
    const sent: string[] = [], queued: string[] = [], failed: { name: string; why: string }[] = [];
    for (const target of f.picked) {
      const name = chat.title(target);
      const r = await forwardTo(f, target, name);
      if (r.kind === 'signed-out') return;
      if (r.kind === 'failed') failed.push({ name, why: r.why }); else if (r.kind === 'sent') sent.push(name); else queued.push(name);
    }
    forwarding$.value = null;
    const one = f.picked.length === 1;
    chat.note([
      sent.length > 0 ? say.chat.forwardedTo(sent.join(', ')) : '',
      queued.length > 0 ? say.chat.forwardQueued(queued.join(', ')) : '',
      ...failed.map((x) => one ? x.why : `${x.name}: ${x.why}`),
    ].filter((x) => x !== '').join(' '));
  }

  /**
   * Sends the words, pictures and files to one conversation as a new message from you, and then the note, if any. The pictures and
   * files are copied by the server first (so that needs a connection: with none, nothing is queued and you are told); the messages
   * then use the same queue as writing, so a lost connection does not lose them. A refusal for good (no longer friends, say) is told
   * here, not left in a thread you are not in.
   */
  async function forwardTo(f: NonNullable<typeof forwarding$.value>, target: string, name: string): Promise<Passed> {
    const t = chat.thread(target);
    const copies: Attachment[] = [];
    for (const a of f.attachments) {
      const copy = await api.copyAttachment(target, a.id);
      if (copy.ok) { copies.push(copy.data); continue; }
      if (copy.error === 'unauthorized') { chat.signIn(); return { kind: 'signed-out' }; }
      return { kind: 'failed', why: copy.error === 'network' ? say.chat.forwardNeedsNetwork(name) : errorText(copy) };
    }
    const queue = (body: string, files: Attachment[], sticker: string | null = null, noMentions = false): string => {
      const clientId = deps.newId();
      const waiting = t.pending.some((x) => x.state === 'queued');
      addPending(t, {
        id: clientId, clientId, seq: 0, conversationId: target, sender: { id: chat.me()!.id, displayName: chat.me()!.displayName }, body,
        createdAt: deps.now().toISOString(), state: waiting ? 'queued' : 'sending', ...(files.length > 0 ? { attachments: files } : {}), ...(sticker ? { sticker } : {}), ...(noMentions ? { noMentions } : {}),
      });
      chat.hold(target, clientId);
      return clientId;
    };
    /** Sends what is queued, and says how this one fared; one refused for good is taken out again. */
    const outcome = async (clientId: string): Promise<Passed> => {
      if (!t.pending.some((x) => x.clientId === clientId && x.state === 'queued')) await chat.flush(target);
      const p = t.pending.find((x) => x.clientId === clientId);
      if (p === undefined) return { kind: 'sent' };
      if (p.state !== 'failed') return { kind: 'queued' };
      chat.discard(target, clientId);
      return { kind: 'failed', why: p.error ? errorText(p.error) : say.chat.forwardFailed(name) };
    };
    // Passed-on words mention nobody (MSG-25), "@all" included; the note after them is your own.
    const passed = await outcome(queue(f.body, copies, f.sticker, f.body.includes('@')));
    // The note goes after what it is about: not at all if that was refused, and behind it in the queue if that is waiting for the network.
    const note = f.note.trim();
    if (note === '' || passed.kind === 'failed') return passed;
    const said = await outcome(queue(note, []));
    return said.kind === 'sent' ? passed : said;
  }

  /**
   * What another app shared goes into the conversation picked: its words after what is already in the message field, its files (read
   * from the app now, so they take the tray's limits and a video its conversion) in the tray. The app then deletes its copies.
   */
  async function shareInto(id: string): Promise<void> {
    const s = sharing$.value;
    if (s === null || s.busy) return;
    s.busy = true;
    chat.note(s.share.files.length > 0 ? say.chat.shareReading : '');
    const taken = await takeShareFiles(s.share);
    deps.shares?.done();
    sharing$.value = null;
    chat.note(taken.failed > 0 ? say.chat.shareUnreadable(taken.failed) : '');
    chat.open(id);
    if (s.share.text.trim() !== '') {
      const before = chat.thread(id).draft;
      chat.setDraft(id, (before.trim() === '' ? s.share.text : `${before}\n${s.share.text}`).slice(0, limits().messageChars));
    }
    chat.addFiles(id, taken.files);
    update();
  }

  return {
    start: startForward,
    /** Something another app shared: the person picks where it goes. */
    share(share: AppShare): void { sharing$.value = { share, q: '', busy: false }; },
    view: () => forwarding$.value === null ? null : <>{forwardPanel(forwarding$.value)}{forwarding$.value.asking ? readableWarning(forwarding$.value) : null}</>,
    shareView: () => sharing$.value === null ? null : sharing$.value === null ? null : sharePanel(sharing$.value),
  };
}
