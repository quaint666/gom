/**
 * Searching an encrypted chat (E2E-61): the server cannot read it, so the history is read back page by page, newest first, each
 * message opened here and matched as the server's search matches (MSG-17). Nothing of it is kept.
 */
import type { Api, ChatMessage, Result, SearchSoFar } from '../api.js';
import { limits } from '../limits.js';
import { matches, searchWords } from '../search.js';

/** The most one history request gives. */
const AT_ONCE = 100;

export async function searchOpened(deps: { history: Api['history']; words(m: ChatMessage): Promise<string | null> }, conversation: string,
  query: string, progress: (sofar: SearchSoFar) => boolean = () => true): Promise<Result<SearchSoFar>> {
  const results: ChatMessage[] = [];
  let before: number | undefined;
  if (searchWords(query).length === 0) return { ok: true, data: { results, reached: null } };
  for (;;) {
    const page = await deps.history(conversation, before, undefined, AT_ONCE);
    if (!page.ok) return page;
    const newestFirst = [...page.data.messages].sort((a, b) => b.seq - a.seq);
    let looked = 0;
    for (const m of newestFirst) {
      if (results.length === limits().searchResults) break;
      looked++;
      if (m.deleted || m.notice) continue;
      const body = await deps.words(m);
      if (body !== null && body !== '' && matches(body, query)) results.push({ ...m, body });
    }
    const last = newestFirst[looked - 1];
    const whole = !page.data.hasMore && looked === newestFirst.length;
    const sofar: SearchSoFar = { results: [...results], reached: whole || last === undefined ? null : last.createdAt };
    if (!progress(sofar) || results.length === limits().searchResults || !page.data.hasMore || last === undefined) return { ok: true, data: sofar };
    before = last.seq;
  }
}
