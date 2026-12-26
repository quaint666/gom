/**
 * What a group's keys show (docs/encryption.md §4), drawn into an element the page leaves to e2e.js, with its own Preact: above the
 * message field, who waits to be let in or why nothing can be sent; in the group's information, who the keys are for and each one's
 * safety number.
 */
import { Fragment, render } from 'preact';
import { useState } from 'preact/hooks';
import { groupWords } from '../strings/groups.js';
import type { GroupView, Row } from './groups.js';

/** The page's own words for a safety number and a changed key, so that each is said one way. */
export interface Words {
  safety: {
    verified: string; verify: string; unverify: string; approve: string;
    none(name: string): string; note(name: string): string; waiting(name: string): string;
  };
  keyChanged(name: string): string;
  cancel: string;
}
export interface Acts {
  words: Words; most: number;
  letIn(id: string): void; restart(): void; verify(id: string, number: string | null): void; approve(id: string, number: string): void;
}

/** The twelve groups of digits, to be laid out in rows of four (the page's `.safety-number`). */
const digits = (number: string) => number.split(' ').map((group, i) => <Fragment key={i}>{i === 0 ? '' : ' '}<span>{group}</span></Fragment>);

/** Broken keys; the way on is named only where this device is offered it. */
const stuck = (view: GroupView): string => {
  const words = groupWords();
  const why = view.direct ? words.chatKeysStuck : words.keysStuck;
  return view.again === undefined ? why : `${why} ${words.restartToGoOn}`;
};

const standing = (view: GroupView, most: number): string | null => {
  const words = groupWords();
  return view.standing === 'unlisted' ? words.youAreWaiting : view.standing === 'devices' ? words.tooManyDevices(most)
    : view.standing === 'stuck' ? stuck(view) : null;
};

/** A changed key of a verified person: its number, and, for one who is not a friend, the way to take it (E2E-59). */
const waiting = (p: Row, acts: Acts) => (
  <div class="safety-waiting" role="alert" data-safety-waiting={p.id} key={p.id}>
    <p>{acts.words.safety.waiting(p.name)}</p>
    <p class="safety-number">{digits(p.waiting!)}</p>
    {p.friend ? <p class="hint">{groupWords().approveInDirect(p.name)}</p>
      : <button class="btn small" type="button" data-safety-approve="" onClick={() => acts.approve(p.id, p.waiting!)}>{acts.words.safety.approve}</button>}
  </div>
);

/** Starting the keys again changes them for everyone and cannot be undone, so it asks first (E2E-89). */
function StartAgain({ trusting, acts }: { trusting: boolean; acts: Acts }) {
  const words = groupWords();
  const [asked, ask] = useState(false);
  return (
    <div class="safety-waiting" data-group-again={trusting ? 'trusting' : 'again'}>
      {trusting ? <p>{words.restartTrusts}</p> : null}
      {asked ? (
        <>
          <p role="alert">{words.restartSure}</p>
          <button class="btn small" type="button" data-restart-yes="" onClick={() => acts.restart()}>{words.restartKeys}</button>
          <button class="btn small secondary" type="button" data-restart-no="" onClick={() => ask(false)}>{acts.words.cancel}</button>
        </>
      ) : <button class="btn small" type="button" data-restart="" onClick={() => ask(true)}>{words.restartKeys}</button>}
    </div>
  );
}

export function drawBar(into: Element, view: GroupView | undefined, acts: Acts): void {
  const words = groupWords();
  const why = view === undefined ? null : standing(view, acts.most);
  render(view === undefined ? null : (
    <>
      {why === null ? null : <p class="closed-note" role="status" data-group-standing={view.standing}>{why}</p>}
      {view.again === undefined ? null : <StartAgain trusting={view.again === 'trusting'} acts={acts} />}
      {view.standing === 'blocked' ? view.people.filter((p) => p.waiting !== null).map((p) => waiting(p, acts)) : null}
      {view.waiting.map((p) => (
        <div class="safety-waiting" role="status" data-group-waiting={p.id} key={p.id}>
          <p>{words.waitingToBeLetIn(p.name)}</p>
          <button class="btn small" type="button" data-let-in="" onClick={() => acts.letIn(p.id)}>{words.letIn}</button>
        </div>))}
    </>
  ), into);
}

export function drawMembers(into: Element, view: GroupView | undefined, acts: Acts): void {
  const why = view === undefined ? null : standing(view, acts.most);
  const { safety } = acts.words;
  render(view === undefined ? null : (
    <>
      {why === null ? null : <p class="hint" role="status">{why}</p>}
      {view.people.map((p) => (
        <div class="info-setting safety" data-group-person={p.id} key={p.id}>
          <h3>{p.name}</h3>
          {p.number === null ? <p class="hint">{safety.none(p.name)}</p> : p.waiting !== null ? waiting(p, acts) : (
            <>
              <p class="hint">{safety.note(p.name)}</p>
              <p class="safety-number" data-safety-number="">{digits(p.number)}</p>
              {p.verified ? (
                <>
                  <p role="status"><b>{safety.verified}</b></p>
                  <button class="btn secondary" type="button" data-safety-unverify="" onClick={() => acts.verify(p.id, null)}>{safety.unverify}</button>
                </>
              ) : <button class="btn" type="button" data-safety-verify="" onClick={() => acts.verify(p.id, p.number)}>{safety.verify}</button>}
            </>)}
        </div>))}
    </>
  ), into);
}
