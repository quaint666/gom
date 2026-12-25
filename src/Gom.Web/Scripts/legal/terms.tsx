import { render } from 'preact';
import { useState } from 'preact/hooks';
import type { Api, Failure } from '../api.js';
import { limits } from '../limits.js';
import { returnTo } from '../returnto.js';
import { say, keepLanguage } from '../say.js';
import { privacy } from './privacywords.js';
import { useBusy } from '../view/hooks.js';
import * as icons from '../view/icons.js';
import { mountView } from '../view/mount.js';
import { Brand, ErrorBox, Gate, LanguageChoice } from '../view/ui.js';
import { AcceptTicks } from '../view/accept.js';
import { legal } from './termswords.js';

type Section = (typeof legal.terms.sections)[number];

const Sections = ({ of }: { of: Section[] }) => <>{of.map((s) => (
  <section key={s.title}>
    <h2>{s.title}</h2>
    {s.paragraphs?.map((p) => <p key={p}>{p}</p>)}
    {s.points === undefined ? null : <ul>{s.points.map((p) => <li key={p}>{p}</li>)}</ul>}
  </section>))}</>;

function Document({ title, children }: { title: string; children: preact.ComponentChildren }) {
  const [back] = useState(returnTo);
  return (
    <div class="page door legal-doc">
      <Gate /><Brand />
      <h1>{title}</h1>
      {children}
      <div class="door-foot">
        <LanguageChoice />
        <a class="btn secondary" href={back.href} data-legal-back="">{icons.back()}{back.label(privacy.home)}</a>
      </div>
    </div>
  );
}

/** /terms, for anyone, signed in or not. */
export function mountTerms(root: HTMLElement, operator: string): void {
  const date = new Intl.DateTimeFormat(say.locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${limits().termsVersion}T00:00:00Z`));
  mountView(root, (
    <Document title={legal.terms.title}>
      <p class="hint">{legal.terms.version(date)}</p>
      <p class="lead">{legal.terms.intro(operator.trim() === '' ? privacy.operatorFallback : operator.trim())}</p>
      <Sections of={legal.terms.sections} />
    </Document>
  ));
}

/** /delete-account, for anyone: what deleting does, and how (Google Play asks for such a page on the web). */
export function mountDeleteAccount(root: HTMLElement): void {
  mountView(root, (
    <Document title={legal.removal.title}>
      <p class="lead">{legal.removal.intro}</p>
      <Sections of={legal.removal.sections} />
      <p><a href={keepLanguage('/privacy')} data-policy-link="">{legal.removal.policy}</a></p>
    </Document>
  ));
}

function TermsGate({ api, done, signedOut }: { api: Api; done: () => void; signedOut: () => void }) {
  const [terms, setTerms] = useState(false);
  const [transfer, setTransfer] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const { busy, start, stop } = useBusy();

  async function onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    if (!terms || !transfer || !start()) return;
    setError(null);
    const result = await api.acceptTerms(limits().termsVersion);
    stop();
    if (result.ok) done(); else setError(result);
  }

  async function signOut(): Promise<void> {
    const result = await api.signOut();
    if (result.ok || result.error === 'unauthorized') signedOut(); else setError(result);
  }

  return (
    // It cannot be dismissed: Escape is refused, and a browser that closes it anyway has it opened again.
    <dialog class="pcard gdlg terms-gate" aria-labelledby="gate-title" data-terms-gate="" onCancel={(e) => e.preventDefault()}
      onKeyDown={(e) => { if (e.key === 'Escape') e.preventDefault(); }} onClose={(e) => { e.currentTarget.showModal?.(); }}>
      <div class="pcard-head gd-head"><h2 id="gate-title">{legal.terms.gateTitle}</h2></div>
      <p>{legal.terms.gateLead}</p>
      <ErrorBox failure={error} />
      <form onSubmit={onSubmit}>
        <AcceptTicks terms={terms} transfer={transfer} setTerms={setTerms} setTransfer={setTransfer} />
        <button class="btn" type="submit" data-terms-accept="" disabled={busy || !terms || !transfer}>{legal.terms.accept}</button>
      </form>
      <p><a href={keepLanguage('/delete-account')}>{legal.terms.deleteInstead}</a></p>
      <button class="btn secondary small" type="button" data-terms-signout="" onClick={() => void signOut()}>{say.common.signOut}</button>
    </dialog>
  );
}

let gate: HTMLElement | null = null;

/** Asks someone who has not accepted these terms, over whatever page they are on; once, however often it is called. */
export function showTermsGate(api: Api, signedOut: () => void): void {
  if (gate?.isConnected) return;
  const host = gate = document.createElement('div');
  document.body.append(host);
  render(<TermsGate api={api} signedOut={signedOut} done={() => { render(null, host); host.remove(); gate = null; }} />, host);
  host.querySelector('dialog')?.showModal?.();
}
