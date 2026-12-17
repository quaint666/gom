import { html, nothing, type TemplateResult } from 'lit-html';
import { live as liveValue } from 'lit-html/directives/live.js';
import { repeat } from 'lit-html/directives/repeat.js';
import type { Attachment, Conversation, User } from '../api.js';
import { takeShareFiles, type AppShare } from '../app.js';
import * as icons from '../icons.js';
import { limits } from '../limits.js';
import { dismissDialog } from '../motion.js';
import { say } from '../say.js';
import { matches } from '../search.js';
import { stickerName, stickerUrl } from '../stickers.js';
import { clip, errorText } from '../text.js';
import { CLIP, type Shown } from './model.js';
import type { Page } from './page.js';
import { addPending, type Thread } from './store.js';

/** How many conversations one message may be passed on to at once: with a note that is twice as many sends, inside the server's burst of 20. */
const FORWARD_MAX = 5;

/** What passing on needs from the page around it. */
export interface ForwardContext {
  me(): User | null;
  /** The conversations in view, and every one the server listed (hidden ones too). */
  shownChats(): Conversation[];
  chats(): Conversation[];
  hiddenMatches(words: string): Conversation[];
  hiddenLabel(): TemplateResult;
  avatar(c: Conversation): TemplateResult;
  title(conversation: string): string;
  thread(conversation: string): Thread;
  persist(): void;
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
  /** What is being passed on, while the person picks where to (at most FORWARD_MAX), with the search over the list and a note to send after it. */
  let forwarding: { body: string; attachments: Attachment[]; sticker: string | null; picked: string[]; q: string; note: string; busy: boolean } | null = null;

  /** What another app shared into Gom, while the person picks the conversation for it (one only), with the search over the list. */
  let sharing: { share: AppShare; q: string; busy: boolean } | null = null;

  /**
   * Where to pass a message on: a dialog with your conversations (newest first, narrowed by what is typed), up to FORWARD_MAX ticked,
   * and a note that is sent after it. It goes as a new message from you, with nothing saying who wrote it first.
   */
  const forwardPanel = (f: NonNullable<typeof forwarding>) => {
    const shown = chat.shownChats().filter((c) => (c.kind !== 'announce' || chat.me()?.isOwner === true) && matches(c.title ?? '', f.q));
    // A hidden one ticked stays in view after the search is cleared, so what is ticked is always seen.
    const found = chat.chats().filter((c) => c.hidden === true && (chat.hiddenMatches(f.q).includes(c) || f.picked.includes(c.id)));
    const full = f.picked.length >= FORWARD_MAX;
    const pictures = f.attachments.filter((a) => a.kind === 'image').length;
    const files = f.attachments.length - pictures;
    const what = [pictures > 0 ? say.chat.pictureCount(pictures) : '', files > 0 ? say.chat.fileCount(files) : ''].filter((x) => x !== '').join(', ');
    const cancel = () => { if (!f.busy) dismissDialog(root.querySelector('[data-forward-panel]'), () => { forwarding = null; update(); }); };
    const pickRow = (c: Conversation) => {
      const on = f.picked.includes(c.id);
      return html`<li><label class="fwd-row">
        <input type="checkbox" data-forward-pick=${c.id} .checked=${on} ?disabled=${f.busy || (!on && full)}
          @change=${(e: Event) => { const yes = (e.target as HTMLInputElement).checked; f.picked = yes ? [...f.picked.filter((x) => x !== c.id), c.id] : f.picked.filter((x) => x !== c.id); update(); }}>
        ${chat.avatar(c)}<span>${c.title ?? '…'}</span></label></li>`;
    };
    return html`
      <dialog class="fwd" aria-labelledby="fwd-title" data-forward-panel data-modal @close=${cancel}
        @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); cancel(); } }}>
        <header class="fwd-head"><h2 id="fwd-title">${say.chat.forward}</h2>
          <button class="ib" type="button" data-close-forward aria-label=${say.common.close} @click=${cancel}>${icons.close()}</button></header>
        <div class="fwd-what">
          ${f.sticker === null ? nothing : html`<img class="fw-stk" src=${stickerUrl(f.sticker)} alt=${say.common.stickerNamed(stickerName(f.sticker))} width="64" height="64">`}
          ${f.body === '' ? nothing : html`<p class="fw-text">${clip(f.body, CLIP.forward)}</p>`}
          ${what === '' ? nothing : html`<p class="hint">${what}</p>`}
        </div>
        <div class="searchfield input">${icons.search()}
          <input type="search" aria-label=${say.common.searchChats} placeholder=${say.common.search} autocomplete="off" maxlength=${limits().nameChars} data-forward-search
            .value=${liveValue(f.q)} @input=${(e: Event) => { f.q = (e.target as HTMLInputElement).value; update(); }}></div>
        ${shown.length === 0 && found.length === 0 ? html`<p class="hint" data-forward-none>${say.chat.noChatsFound}</p>` : html`
          <div class="fwd-list">
          ${shown.length === 0 ? nothing : html`<ul class="rows">${repeat(shown, (c) => c.id, pickRow)}</ul>`}
          ${found.length === 0 ? nothing : html`${chat.hiddenLabel()}<ul class="rows" data-hidden-list>${repeat(found, (c) => c.id, pickRow)}</ul>`}</div>`}
        ${full ? html`<p class="hint" data-forward-full>${say.chat.forwardMax(FORWARD_MAX)}</p>` : nothing}
        <textarea class="fwd-note" rows="2" aria-label=${say.chat.forwardNote} placeholder=${say.chat.forwardNotePlaceholder} maxlength=${limits().messageChars} data-forward-note
          .value=${liveValue(f.note)} @input=${(e: Event) => { f.note = (e.target as HTMLTextAreaElement).value; }}></textarea>
        <footer class="fwd-foot">
          <button class="btn secondary" type="button" data-cancel-forward ?disabled=${f.busy} @click=${cancel}>${say.common.cancel}</button>
          <button class="btn" type="button" data-forward-send ?disabled=${f.busy || f.picked.length === 0} @click=${() => void sendForward()}>
            ${say.chat.forward}${f.picked.length > 0 ? ` (${f.picked.length})` : ''}</button>
        </footer>
      </dialog>`;
  };

  /**
   * Where to put what another app shared: your conversations (newest first, narrowed by what is typed). One tap opens it with the
   * words in its message field and the files in its tray; nothing is sent until the person sends it.
   */
  const sharePanel = (s: NonNullable<typeof sharing>) => {
    const shown = chat.shownChats().filter((c) => (c.kind !== 'announce' || chat.me()?.isOwner === true) && matches(c.title ?? '', s.q));
    const pictures = s.share.files.filter((f) => f.type.startsWith('image/')).length;
    const files = s.share.files.length - pictures;
    const what = [pictures > 0 ? say.chat.pictureCount(pictures) : '', files > 0 ? say.chat.fileCount(files) : ''].filter((x) => x !== '').join(', ');
    const cancel = () => { if (!s.busy) dismissDialog(root.querySelector('[data-share-panel]'), () => { sharing = null; deps.shares?.done(); update(); }); };
    return html`
      <dialog class="fwd" aria-labelledby="share-title" data-share-panel data-modal @close=${cancel}
        @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); cancel(); } }}>
        <header class="fwd-head"><h2 id="share-title">${say.chat.shareTitle}</h2>
          <button class="ib" type="button" data-close-share aria-label=${say.common.close} @click=${cancel}>${icons.close()}</button></header>
        <div class="fwd-what">
          ${s.share.text.trim() === '' ? nothing : html`<p class="fw-text">${clip(s.share.text, CLIP.forward)}</p>`}
          ${what === '' ? nothing : html`<p class="hint">${what}</p>`}
        </div>
        <div class="searchfield input">${icons.search()}
          <input type="search" aria-label=${say.common.searchChats} placeholder=${say.common.search} autocomplete="off" maxlength=${limits().nameChars} data-share-search
            .value=${liveValue(s.q)} @input=${(e: Event) => { s.q = (e.target as HTMLInputElement).value; update(); }}></div>
        ${shown.length === 0 ? html`<p class="hint" data-share-none>${say.chat.noChatsFound}</p>` : html`
          <div class="fwd-list"><ul class="rows">${repeat(shown, (c) => c.id, (c) => html`<li>
            <button class="fwd-row" type="button" data-share-pick=${c.id} ?disabled=${s.busy} @click=${() => void shareInto(c.id)}>${chat.avatar(c)}<span>${c.title ?? '…'}</span></button></li>`)}</ul></div>`}
        <footer class="fwd-foot">
          <button class="btn secondary" type="button" data-cancel-share ?disabled=${s.busy} @click=${cancel}>${say.common.cancel}</button>
        </footer>
      </dialog>`;
  };

  /** Opens the dialog for passing on these words, pictures and files, or a sticker (a whole message, or one picture from the viewer). */
  function startForward(body: string, attachments: Attachment[], sticker: string | null = null): void {
    chat.closeMenu();
    forwarding = { body, attachments, sticker, picked: [], q: '', note: '', busy: false };
    update();
    root.querySelector<HTMLInputElement>('[data-forward-search]')?.focus();
  }

  /** Passes it on to each ticked conversation in turn, then says in one line how that went. */
  async function sendForward(): Promise<void> {
    const f = forwarding;
    if (f === null || f.busy || f.picked.length === 0 || chat.me() === null) return;
    f.busy = true;
    chat.note(f.attachments.length > 0 ? say.chat.forwarding : '');
    update();
    const sent: string[] = [], queued: string[] = [], failed: { name: string; why: string }[] = [];
    for (const target of f.picked) {
      const name = chat.title(target);
      const r = await forwardTo(f, target, name);
      if (r.kind === 'signed-out') return;
      if (r.kind === 'failed') failed.push({ name, why: r.why }); else if (r.kind === 'sent') sent.push(name); else queued.push(name);
    }
    forwarding = null;
    const one = f.picked.length === 1;
    chat.note([
      sent.length > 0 ? say.chat.forwardedTo(sent.join(', ')) : '',
      queued.length > 0 ? say.chat.forwardQueued(queued.join(', ')) : '',
      ...failed.map((x) => one ? x.why : `${x.name}: ${x.why}`),
    ].filter((x) => x !== '').join(' '));
    update();
  }

  /**
   * Sends the words, pictures and files to one conversation as a new message from you, and then the note, if any. The pictures and
   * files are copied by the server first (so that needs a connection: with none, nothing is queued and you are told); the messages
   * then use the same queue as writing, so a lost connection does not lose them. A refusal for good (no longer friends, say) is told
   * here, not left in a thread you are not in.
   */
  async function forwardTo(f: NonNullable<typeof forwarding>, target: string, name: string): Promise<Passed> {
    const t = chat.thread(target);
    const copies: Attachment[] = [];
    for (const a of f.attachments) {
      const copy = await api.copyAttachment(target, a.id);
      if (copy.ok) { copies.push(copy.data); continue; }
      if (copy.error === 'unauthorized') { chat.signIn(); return { kind: 'signed-out' }; }
      return { kind: 'failed', why: copy.error === 'network' ? say.chat.forwardNeedsNetwork(name) : errorText(copy) };
    }
    const queue = (body: string, files: Attachment[], sticker: string | null = null): string => {
      const clientId = deps.newId();
      const waiting = t.pending.some((x) => x.state === 'queued');
      addPending(t, {
        id: clientId, clientId, seq: 0, conversationId: target, sender: { id: chat.me()!.id, displayName: chat.me()!.displayName }, body,
        createdAt: deps.now().toISOString(), state: waiting ? 'queued' : 'sending', ...(files.length > 0 ? { attachments: files } : {}), ...(sticker ? { sticker } : {}),
      });
      chat.persist();
      update();
      return clientId;
    };
    /** Sends what is queued, and says how this one fared; one refused for good is taken out again. */
    const outcome = async (clientId: string): Promise<Passed> => {
      if (!t.pending.some((x) => x.clientId === clientId && x.state === 'queued')) await chat.flush(target);
      const p = t.pending.find((x) => x.clientId === clientId);
      if (p === undefined) return { kind: 'sent' };
      if (p.state !== 'failed') return { kind: 'queued' };
      t.pending = t.pending.filter((x) => x.clientId !== clientId);
      chat.persist();
      return { kind: 'failed', why: p.error ? errorText(p.error) : say.chat.forwardFailed(name) };
    };
    const passed = await outcome(queue(f.body, copies, f.sticker));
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
    const s = sharing;
    if (s === null || s.busy) return;
    s.busy = true;
    chat.note(s.share.files.length > 0 ? say.chat.shareReading : '');
    update();
    const taken = await takeShareFiles(s.share);
    deps.shares?.done();
    sharing = null;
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
    share(share: AppShare): void { sharing = { share, q: '', busy: false }; update(); },
    view: () => forwarding === null ? nothing : forwardPanel(forwarding),
    shareView: () => sharing === null ? nothing : sharePanel(sharing),
  };
}
