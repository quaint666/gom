import { useState } from 'preact/hooks';
import type { Api, Failure } from '../api.js';
import { limits } from '../limits.js';
import { returnTo } from '../returnto.js';
import { say } from '../say.js';
import { useBusy } from '../view/hooks.js';
import * as icons from '../view/icons.js';
import { mountView } from '../view/mount.js';
import { Brand, ErrorBox, Gate } from '../view/ui.js';

/** When the policy's words last changed: shown at the top, in the page's language. Change it with the words. */
export const POLICY_DATE = '2026-12-24';

/**
 * The privacy policy, in the page's language (a signed-in person's choice as this device knows it, else the browser's), and a form
 * to write to the operator (Play wants a way to ask about privacy). Public: no sign-in needed. Who runs this Gom comes from the
 * server's configuration (`data-operator`, Site:Operator), and so do a proxy that can read the traffic (Site:Proxy) and how long
 * backups keep deleted data (Site:BackupKeepDays), each said only when set.
 */
export function mountPrivacy(root: HTMLElement, operator: string, api: Pick<Api, 'contact'>, source = '', server: { proxy: string; backupDays: string } = { proxy: '', backupDays: '' }): void {
  mountView(root, <Privacy operator={operator} api={api} source={source} server={server} />);
}

function Privacy({ operator, api, source, server }: { operator: string; api: Pick<Api, 'contact'>; source: string; server: { proxy: string; backupDays: string } }) {
  const proxy = server.proxy.trim();
  const date = new Intl.DateTimeFormat(say.locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${POLICY_DATE}T00:00:00Z`));
  const who = operator.trim() === '' ? say.privacy.operatorFallback : operator.trim();
  const [back] = useState(returnTo);
  const [body, setBody] = useState('');
  const [replyTo, setReplyTo] = useState('');
  const [trap, setTrap] = useState('');
  const { busy, start, stop } = useBusy();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<Failure | null>(null);

  async function onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    setError(null);
    const result = await api.contact(body, replyTo, trap);
    stop();
    if (result.ok) { setSent(true); setBody(''); setReplyTo(''); } else setError(result);
  }

  const form = sent
    ? <p class="note" role="status" data-contact-sent="">{say.privacy.contactSent}</p>
    : (
      <form onSubmit={onSubmit} data-contact-form="">
        <ErrorBox failure={error} />
        <div class="field">
          <label for="contact-body">{say.privacy.contactBody}</label>
          <div class="input"><textarea id="contact-body" name="body" rows={5} required maxlength={limits().contactChars}
            value={body} onInput={(e) => setBody(e.currentTarget.value)} /></div>
        </div>
        <div class="field">
          <label for="contact-reply">{say.privacy.contactReply}</label>
          <div class="input"><input id="contact-reply" name="replyTo" type="text" autocomplete="email" maxlength={limits().contactReplyChars}
            value={replyTo} onInput={(e) => setReplyTo(e.currentTarget.value)} /></div>
          <p class="hint">{say.privacy.contactReplyHint}</p>
        </div>
        <div class="sr-only" aria-hidden="true"><label for="contact-website">{say.privacy.contactTrap}</label>
          <input id="contact-website" name="website" type="text" tabindex={-1} autocomplete="off"
            value={trap} onInput={(e) => setTrap(e.currentTarget.value)} /></div>
        <button class="btn" type="submit" disabled={busy}>{say.privacy.contactSend}</button>
      </form>);

  return (
    <article class="page policy" data-privacy="">
      <Gate />
      <a class="btn secondary small home-btn" href={back.href} data-home-top="">{icons.back()}{back.label(say.privacy.home)}</a>
      <a class="policy-home" href={back.href}><Brand /></a>
      <h1>{say.privacy.title}</h1>
      <p class="hint" data-policy-date="">{say.privacy.updated(date)}</p>
      <p data-policy-intro="">{say.privacy.intro(who)}</p>
      {say.privacy.sections(limits()).map((s, i) => (
        <section><details class="fold" open={i === 0}><summary>{icons.chevron()}<h2>{s.heading}</h2></summary><ul>{s.items.map((item) => <li>{item}</li>)}
          {s.about === 'access' && proxy !== '' ? <li data-policy-proxy="">{say.privacy.proxy(proxy)}</li> : null}
          {s.about === 'keeping' && server.backupDays !== '' ? <li data-policy-backups="">{say.privacy.backups(server.backupDays)}</li> : null}</ul></details></section>
      ))}
      {source === '' ? null : <section data-source=""><h2>{say.privacy.sourceHeading}</h2><p>{say.privacy.sourceLead} <a href={source} target="_blank" rel="noopener" data-source-link="">{source}</a></p></section>}
      <section data-contact=""><h2>{say.privacy.contactHeading}</h2><p>{say.privacy.contactLead(limits().contactKeepDays)}</p>{form}</section>
      <a class="btn secondary home-btn" href={back.href} data-home="">{icons.back()}{back.label(say.privacy.home)}</a>
    </article>
  );
}
