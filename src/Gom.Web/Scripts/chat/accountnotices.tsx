import { useState } from 'preact/hooks';
import type { AccountNotice, Failure } from '../api.js';
import { say } from '../say.js';
import { formatTime } from '../ui.js';
import { ErrorBox, PasswordField } from '../view/ui.js';
import type { Page } from './page.js';

/** Told to Settings, so it can say why the person is there. */
export const NOT_ME = 'gom.not-me';

interface CardProps {
  page: Page;
  notice: AccountNotice;
  dismiss: (id: string) => void;
  ended: () => void;
}

/** One thing that happened to the account. A new sign-in is answered; anything else is only seen. */
function Card({ page, notice, dismiss, ended }: CardProps) {
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const words = wordsOf(notice);

  async function notMe(event: Event): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    const result = await page.api.notMe(notice.id, password);
    setBusy(false);
    if (result.ok) ended(); else setError(result);
  }

  return (
    <div class="pushbar" role="status" data-account-notice={notice.kind}>
      <span>{words}, {formatTime(notice.at)}</span>
      {asking ? (
        <form class="ask stacked" data-not-me-form="" onSubmit={(e) => void notMe(e)}>
          <p class="hint">{say.accountNotices.askPassword}</p>
          <ErrorBox failure={error} />
          <PasswordField label={say.account.password} name="not-me-password" autocomplete="current-password" value={password} shown={shown}
            onInput={setPassword} onToggle={() => setShown((on) => !on)} />
          <button class="btn danger" type="submit" disabled={busy}>{say.accountNotices.end}</button>
          <button class="btn secondary" type="button" data-not-me-cancel="" onClick={() => { setAsking(false); setPassword(''); setError(null); }}>{say.common.cancel}</button>
        </form>
      ) : notice.kind === 'sign_in' ? (
        <>
          <button class="btn small" type="button" data-notice-ok="" onClick={() => dismiss(notice.id)}>{say.accountNotices.itWasMe}</button>
          <button class="btn secondary small" type="button" data-notice-not-me="" onClick={() => setAsking(true)}>{say.accountNotices.notMe}</button>
        </>
      ) : <button class="btn small" type="button" data-notice-ok="" onClick={() => dismiss(notice.id)}>{say.accountNotices.ok}</button>}
    </div>
  );
}

/** What one notice says, in this page's language. */
const wordsOf = (notice: AccountNotice): string => {
  const said = say.accountNotices[notice.kind];
  return typeof said === 'function' ? said(notice.device) : said;
};

/**
 * The cards about the person's own account at the top of the chat list (ACC-25, ACC-26, ACC-28). `arrived` is told of each one
 * that was not there at an earlier look.
 */
export function createAccountNotices(page: Page, chat: { changePassword: () => void; arrived?: (words: string) => void }) {
  const { api } = page;
  const notices$ = page.held<AccountNotice[]>([]);
  /** The notices of the last look; null until the first, so opening the page announces nothing that was waiting. */
  let seen: Set<string> | null = null;

  /** Looks again. A failure is ignored: the cards come with the next look. */
  async function refresh(): Promise<void> {
    const result = await api.accountNotices();
    if (!result.ok) return;
    for (const n of result.data) if (seen !== null && !seen.has(n.id)) chat.arrived?.(wordsOf(n));
    seen = new Set(result.data.map((n) => n.id));
    notices$.value = result.data;
  }

  const drop = (id: string) => { notices$.value = notices$.value.filter((n) => n.id !== id); };

  async function dismiss(id: string): Promise<void> {
    if ((await api.dismissNotice(id)).ok) drop(id);
  }

  function ended(): void {
    try { sessionStorage.setItem(NOT_ME, '1'); } catch { /* no storage: the line is left out */ }
    chat.changePassword();
  }

  /** The sign-ins have been opened from their one card: they stay listed while the page is. */
  const opened$ = page.held(false);

  const card = (n: AccountNotice) => <Card key={n.id} page={page} notice={n} dismiss={(id) => void dismiss(id)} ended={ended} />;

  /** Two or more new sign-ins are one card until opened (ACC-43), so that they do not push the chats off the screen. */
  function view() {
    const all = notices$.value;
    const signIns = all.filter((n) => n.kind === 'sign_in').length;
    if (signIns < 2 || opened$.value) return all.map(card);
    return [
      <div key="sign-ins" class="pushbar" role="status" data-sign-ins={signIns}>
        <span>{say.accountNotices.signIns(signIns)}</span>
        <button class="btn small" type="button" data-sign-ins-open="" onClick={() => { opened$.value = true; }}>{say.accountNotices.show}</button>
      </div>,
      ...all.filter((n) => n.kind !== 'sign_in').map(card),
    ];
  }

  return { refresh, view };
}
