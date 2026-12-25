import type { ChatMessage } from '../api.js';
import * as icons from '../view/icons.js';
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
  const { root, api, deps, fail } = page;
  /** `looking` and `reached` are an encrypted chat's: it is read back on the device, and says how far it has got (E2E-61). */
  const searching$ = page.held<{ q: string; results: ChatMessage[] | null; asked: string; ticket: number; looking?: boolean; reached?: string | null } | null>(null);

  const found$ = page.held<string | null>(null);

  let threadSearchTimer: number | null = null;

  /** Looking for words in this conversation: a field, and the messages that contain them, newest first. */
  const searchPanel = (s: NonNullable<typeof searching$.value>) => (
    <div class="searchbar" role="search">
      <form data-search-form="" onSubmit={(e) => { e.preventDefault(); searchNow(); }}>
        <div class="searchfield input">{icons.search()}
          <input type="search" name="q" aria-label={say.chat.searchWords} placeholder={say.chat.searchMessages} autocomplete="off" maxlength={limits().searchChars} enterkeyhint="search"
            value={s.q} onInput={(e) => { s.q = e.currentTarget.value; searchSoon(s); }}
            onKeyDown={(e) => { if (e.key === 'Escape') { searching$.value = null; } }} />
          <button class="clear" type="button" data-close-search="" aria-label={say.chat.closeSearch} onClick={() => { searching$.value = null; }}>{icons.close()}</button>
        </div>
      </form>
      {s.reached === undefined || s.results === null ? null : (
        <p class="hint" role="status" data-search-reached="">{s.reached === null ? say.chat.searchedAll
          : s.looking ? say.chat.searching(listTime(s.reached, deps.now())) : say.chat.searchedTo(listTime(s.reached, deps.now()))}</p>)}
      {s.results === null || (s.results.length === 0 && s.looking) ? null : s.results.length === 0
        ? <p class="hint" data-no-results="">{say.chat.noMessagesFound}</p>
        : <ul class="results">{s.results.map((r) => (
          <li key={r.id}><button type="button" class="result" data-result={r.id} onClick={() => void reveal(r)}>
            <b>{r.sender.id === chat.myId() ? say.common.you : r.sender.displayName}</b><small>{listTime(r.createdAt, deps.now())}</small>
            <span>{marked(markedExcerpt(r.body, s.asked, CLIP.result))}</span></button></li>))}</ul>}
    </div>
  );

  /** The words a search found, in bold. */
  const marked = (runs: Run[]) => runs.map((r) => r.hit ? <mark>{r.text}</mark> : r.text);

  /** Searches the open conversation once typing pauses; emptied, the results go. A character or two waits for Enter. */
  function searchSoon(s: NonNullable<typeof searching$.value>): void {
    if (threadSearchTimer !== null) deps.timer.clear(threadSearchTimer);
    threadSearchTimer = null;
    const q = s.q.trim();
    if (q === '') { s.ticket++; s.results = null; s.asked = ''; delete s.reached; return; }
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
    if (searching$.value === null || open === null) return;
    const s = searching$.value;
    const q = s.q.trim();
    if (q === '') return;
    // Only the newest question may fill the list: an older, slower answer is dropped.
    const ticket = ++s.ticket;
    s.asked = q;
    const wanted = () => searching$.value === s && s.ticket === ticket;
    delete s.reached;
    const result = await api.search(open, q, (sofar) => {
      if (!wanted()) return false;
      Object.assign(s, { results: sofar.results, reached: sofar.reached, looking: true });
      page.update();
      return true;
    });
    if (!wanted()) return;
    s.looking = false;
    if (!result.ok) { page.update(); fail(result); return; }
    s.results = result.data.results;
    if (result.data.reached !== undefined) s.reached = result.data.reached;
    page.update();
    chat.clearError();
  }

  /**
   * Goes to a message (found by the search, pinned, or a picture's): older pages are loaded until it is there, then it is brought
   * into view and marked for a moment. On a phone the information page covers the thread, so it is closed first.
   */
  async function reveal(m: { id: string; conversationId: string }): Promise<void> {
    chat.closeInfoPage();
    const id = m.conversationId;
    const t = chat.thread(id);
    searching$.value = null;
    if (!t.loaded) await chat.loadHistory(id);   // just opened from the list's search
    t.pinsOpen = false;
    t.stick = false;
    t.jump = false;
    page.flush();
    if (!t.messages.some((x) => x.id === m.id) && t.hasMore) await chat.loadOlder(id, m.id);   // further back than the server reaches in one jump: not found
    found$.value = m.id;
    page.flush();
    const box = root.querySelector<HTMLElement>('.msgs');
    const row = root.querySelector<HTMLElement>(`[data-msg="${m.id}"]`);
    if (box !== null && row !== null) chat.scrollWithin(box, row, 'center');
    deps.timer.set(() => { if (found$.value === m.id) { found$.value = null; } }, 2500);
  }

  return {
    isOpen: (): boolean => searching$.value !== null,
    toggle(): void { if (searching$.value === null) start(); else { searching$.value = null; } },
    /** Another conversation, or none, is open now: the words and results were this one's. */
    close(): void { searching$.value = null; },
    /** Opens the field (keeping what is already asked) and puts the cursor in it. */
    start,
    view: () => searching$.value === null ? null : searching$.value === null ? null : searchPanel(searching$.value),
    reveal,
    /** The message just gone to, marked for a moment. */
    marks: (message: string): boolean => found$.value === message,
    /** A message that is gone leaves the results. */
    forget(message: string): void { if (searching$.value?.results) searching$.value.results = searching$.value.results.filter((r) => r.id !== message); },
  };

  function start(): void {
    searching$.value ??= { q: '', results: null, asked: '', ticket: 0 };
    page.flush();
    root.querySelector<HTMLInputElement>('.searchbar input')?.focus();
  }
}
