/**
 * A one-to-one chat's safety number (E2E-57 to E2E-59): in the chat's information, where the other is marked verified, and above the
 * message field while a verified person's changed key waits to be approved. The keys themselves are e2e.js's.
 */
import { Fragment } from 'preact';
import type { Conversation } from '../api.js';
import type { Safety } from '../e2e/safety.js';
import { say } from '../say.js';
import type { Page } from './page.js';

/** What the page is handed, by conversation. */
export interface SafetyKeeper {
  read(conversation: string): Promise<Safety | null>;
  verify(conversation: string, number: string | null): Promise<void>;
  approve(conversation: string, number: string): Promise<void>;
}

/** The twelve groups, to be laid out in rows of four; the spaces between them stay in what is copied or read out. */
const digits = (number: string) => number.split(' ').map((group, i) => <Fragment key={i}>{i === 0 ? '' : ' '}<span>{group}</span></Fragment>);

export function createSafety(page: Page) {
  const keeper = page.deps.safety;
  const known = page.held.map<string, Safety>();

  async function load(conversation: string): Promise<void> {
    const now = await keeper?.read(conversation).catch(() => null);
    if (!now) return;
    known.set(conversation, now);
    page.update();
  }

  const then = async (conversation: string, act: Promise<void> | undefined) => { await act?.catch(() => undefined); await load(conversation); };

  /** The part of the information panel. */
  const view = (c: Conversation) => {
    const now = known.get(c.id);
    const name = c.title ?? '';
    if (now === undefined) return <div class="info-setting safety" data-safety="" />;
    return (
      <div class="info-setting safety" data-safety="">
        {now.number === null ? <p class="hint">{say.safety.none(name)}</p> : (
          <>
            <p class="hint">{say.safety.note(name)}</p>
            <p class="safety-number" data-safety-number="">{digits(now.waiting ?? now.number)}</p>
            {now.waiting !== null ? null : now.verified ? (
              <>
                <p role="status"><b>{say.safety.verified}</b></p>
                <button class="btn secondary" type="button" data-safety-unverify="" onClick={() => void then(c.id, keeper?.verify(c.id, null))}>{say.safety.unverify}</button>
              </>
            ) : <button class="btn" type="button" data-safety-verify="" onClick={() => void then(c.id, keeper?.verify(c.id, now.number))}>{say.safety.verify}</button>}
          </>)}
      </div>
    );
  };

  /** Above the message field, while a key waits. */
  const bar = (c: Conversation) => {
    const waiting = known.get(c.id)?.waiting;
    if (!waiting) return null;
    return (
      <div class="safety-waiting" role="alert" data-safety-waiting="">
        <p>{say.safety.waiting(c.title ?? '')}</p>
        <p class="safety-number">{digits(waiting)}</p>
        <button class="btn small" type="button" data-safety-approve="" onClick={() => void then(c.id, keeper?.approve(c.id, waiting))}>{say.safety.approve}</button>
      </div>
    );
  };

  return {
    load, view, bar,
    /** What the row in the panel says beside its name. */
    label: (conversation: string): string | null => known.get(conversation)?.verified ? say.safety.verified : null,
    /** Nothing is to be sent into it for now. */
    blocked: (conversation: string): boolean => Boolean(known.get(conversation)?.waiting),
  };
}

export type SafetyPart = ReturnType<typeof createSafety>;
