import { html, nothing } from 'lit-html';
import { live as liveValue } from 'lit-html/directives/live.js';
import type { ChatMessage } from '../api.js';
import * as icons from '../icons.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { markedExcerpt, type Run } from '../search.js';
import { CLIP, listTime } from './model.js';
import type { Page } from './page.js';

/** How long typing must pause before a search is sent, and the fewest characters that search as you type (Enter searches any). */
const SEARCH_WAIT_MS = 300;
const SEARCH_AS_YOU_TYPE_CHARS = 2;

/** What searching needs from the page around it. */
export interface SearchContext {
  openId(): string | null;
  myId(): string | undefined;
  thread(conversation: string): { messages: readonly Readonly<ChatMessage>[]; loaded: boolean; hasMore: boolean; pinsOpen: boolean; stick: boolean; jump: boolean };
  loadHistory(conversation: string): Promise<void>;
  loadOlder(conversation: string, to: string): Promise<void>;
  closeInfoPage(): void;
  scrollWithin(box: HTMLElement, el: HTMLElement, where: 'start' | 'center'): void;
  clearError(): void;
}

/** Searching the open conversation, and going to a message: one found, pinned, quoted or pictured. */
export function createSearch(page: Page, chat: SearchContext) {
  const { root, api, deps, update, fail } = page;
  let searching: { q: string; results: ChatMessage[] | null; asked: string; ticket: number } | null = null;

  let found: string | null = null;

  let threadSearchTimer: number | null = null;

  /** Looking for words in this conversation: a field, and the messages that contain them, newest first. */
  const searchPanel = (s: NonNullable<typeof searching>) => html`
    <div class="searchbar" role="search">
      <form data-search-form @submit=${(e: Event) => { e.preventDefault(); searchNow(); }}>
        <div class="searchfield input">${icons.search()}
          <input type="search" name="q" aria-label=${say.chat.searchWords} placeholder=${say.chat.searchMessages} autocomplete="off" maxlength=${limits().searchChars} enterkeyhint="search"
            .value=${liveValue(s.q)} @input=${(e: Event) => { s.q = (e.target as HTMLInputElement).value; searchSoon(s); }}
            @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') { searching = null; update(); } }}>
          <button class="clear" type="button" data-close-search aria-label=${say.chat.closeSearch} @click=${() => { searching = null; update(); }}>${icons.close()}</button>
        </div>
      </form>
      ${s.results === null ? nothing : s.results.length === 0
        ? html`<p class="hint" data-no-results>${say.chat.noMessagesFound}</p>`
        : html`<ul class="results">${s.results.map((r) => html`
          <li><button type="button" class="result" data-result=${r.id} @click=${() => void reveal(r)}>
            <b>${r.sender.id === chat.myId() ? say.common.you : r.sender.displayName}</b><small>${listTime(r.createdAt, deps.now())}</small>
            <span>${marked(markedExcerpt(r.body, s.asked, CLIP.result))}</span></button></li>`)}</ul>`}
    </div>`;

  /** The words a search found, in bold. */
  const marked = (runs: Run[]) => runs.map((r) => r.hit ? html`<mark>${r.text}</mark>` : r.text);

  /** Searches the open conversation once typing pauses; emptied, the results go. A character or two waits for Enter. */
  function searchSoon(s: NonNullable<typeof searching>): void {
    if (threadSearchTimer !== null) deps.timer.clear(threadSearchTimer);
    threadSearchTimer = null;
    const q = s.q.trim();
    if (q === '') { s.ticket++; s.results = null; s.asked = ''; update(); return; }
    if ([...q].length < SEARCH_AS_YOU_TYPE_CHARS) return;
    threadSearchTimer = deps.timer.set(() => { threadSearchTimer = null; void runSearch(); }, SEARCH_WAIT_MS);
  }

  function searchNow(): void {
    if (threadSearchTimer !== null) deps.timer.clear(threadSearchTimer);
    threadSearchTimer = null;
    void runSearch();
  }

  async function runSearch(): Promise<void> {
    const open = chat.openId();
    if (searching === null || open === null) return;
    const s = searching;
    const q = s.q.trim();
    if (q === '') return;
    // Only the newest question may fill the list: an older, slower answer is dropped.
    const ticket = ++s.ticket;
    s.asked = q;
    const result = await api.search(open, q);
    if (searching !== s || s.ticket !== ticket) return;
    if (!result.ok) { fail(result); return; }
    s.results = result.data.results;
    chat.clearError();
    update();
  }

  /**
   * Goes to a message (found by the search, pinned, or a picture's): older pages are loaded until it is there, then it is brought
   * into view and marked for a moment. On a phone the information page covers the thread, so it is closed first.
   */
  async function reveal(m: { id: string; conversationId: string }): Promise<void> {
    chat.closeInfoPage();
    const id = m.conversationId;
    const t = chat.thread(id);
    searching = null;
    if (!t.loaded) await chat.loadHistory(id);   // just opened from the list's search
    t.pinsOpen = false;
    t.stick = false;
    t.jump = false;
    update();
    if (!t.messages.some((x) => x.id === m.id) && t.hasMore) await chat.loadOlder(id, m.id);   // further back than the server reaches in one jump: not found
    found = m.id;
    update();
    const box = root.querySelector<HTMLElement>('.msgs');
    const row = root.querySelector<HTMLElement>(`[data-msg="${m.id}"]`);
    if (box !== null && row !== null) chat.scrollWithin(box, row, 'center');
    deps.timer.set(() => { if (found === m.id) { found = null; update(); } }, 2500);
  }

  return {
    isOpen: (): boolean => searching !== null,
    toggle(): void { if (searching === null) start(); else { searching = null; update(); } },
    /** Opens the field (keeping what is already asked) and puts the cursor in it. */
    start,
    view: () => searching === null ? nothing : searchPanel(searching),
    reveal,
    /** The message just gone to, marked for a moment. */
    marks: (message: string): boolean => found === message,
    /** A message that is gone leaves the results. */
    forget(message: string): void { if (searching?.results) searching.results = searching.results.filter((r) => r.id !== message); },
  };

  function start(): void {
    searching ??= { q: '', results: null, asked: '', ticket: 0 };
    update();
    root.querySelector<HTMLInputElement>('.searchbar input')?.focus();
  }
}
