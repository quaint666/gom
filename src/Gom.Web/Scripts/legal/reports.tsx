import { useState } from 'preact/hooks';
import type { Api, Failure, OwnerReport, ReportLine, Result } from '../api.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { formatTime } from '../ui.js';
import { useBusy, useOnce } from '../view/hooks.js';
import { mountView } from '../view/mount.js';
import { ErrorBox } from '../view/ui.js';
import { words } from './words.js';

type Asking = { id: string; what: 'remove' | 'lock' | 'close' } | null;

/** The copied message's line: its words, then what it carried (files themselves are not copied). */
function said(l: ReportLine): string {
  const also = [l.sticker ? words.reports.sticker : '', l.pictures > 0 ? words.reports.pictures(l.pictures) : '', l.videos > 0 ? words.reports.videos(l.videos) : '',
    l.files > 0 ? words.reports.files(l.files) : ''].filter((x) => x !== '').map((x) => `[${x}]`);
  return [l.encrypted ? words.reports.encrypted : l.body, ...also].filter((x) => x !== '').join(' ');
}

function Reports({ api, changed }: { api: Api; changed: () => void }) {
  const [reports, setReports] = useState<OwnerReport[] | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [error, setError] = useState<Failure | null>(null);
  const { busy, start, stop } = useBusy();

  async function load(): Promise<void> {
    const result = await api.reports();
    if (result.ok) setReports(result.data.reports); else setError(result);
  }
  useOnce(() => { void load(); });

  async function act(call: () => Promise<Result<void>>): Promise<void> {
    if (!start()) return;
    setError(null);
    const result = await call();
    stop();
    setAsking(null);
    if (!result.ok) { setError(result); return; }
    await load();
    changed();
  }

  const question = (r: OwnerReport) => {
    if (asking?.id !== r.id) return null;
    const [text, yes] = asking.what === 'remove' ? [words.reports.removeQ, () => api.removeReported(r.id)]
      : asking.what === 'lock' ? [words.reports.lockQ(r.about!.displayName), () => api.disableMember(r.about!.gomId)]
      : [words.reports.closeQ, () => api.closeReport(r.id)];
    return (
      <div class="ask" role="group" data-report-ask="">
        <p>{text}</p>
        <button class="btn small danger" type="button" data-report-yes="" disabled={busy} onClick={() => void act(yes)}>{words.reports[asking.what]}</button>
        <button class="btn secondary small" type="button" data-report-no="" onClick={() => setAsking(null)}>{say.common.no}</button>
      </div>
    );
  };

  return (
    <div class="page owner-part" data-owner-part="reports">
      <ErrorBox failure={error} />
      <p class="hint">{words.reports.lead(limits().reportKeepDays)}</p>
      {reports === null ? (error === null ? <p class="hint" role="status">{say.common.loading}</p> : null) : reports.length === 0 ? <p class="hint" data-no-reports="">{words.reports.none}</p> : reports.map((r) => (
        <article key={r.id} class="card report" data-report-id={r.id}>
          <b>{words.reports.kind[r.kind]}</b>
          <small class="hint">{formatTime(r.createdAt)}</small>
          <p>{words.reports.by(`${r.reporter.displayName} (@${r.reporter.gomId})`)}</p>
          {r.about === null ? null : <p>{words.reports.about(`${r.about.displayName} (@${r.about.gomId})`)}{r.about.locked ? <> <span class="tag" data-report-locked="">{words.reports.locked}</span></> : null}</p>}
          {r.group === null ? null : <p>{words.reports.group(r.group)}</p>}
          {r.note === null ? null : <p class="request-note" data-report-note="">{r.note}</p>}
          {r.lines.length === 0 ? null : (
            <ol class="report-lines">{r.lines.map((l, i) => (
              <li key={i} class={l.reported ? 'reported' : ''} data-reported={l.reported ? '' : undefined}>
                <small><b>{l.sender}</b> · {formatTime(l.at)}{l.reported ? <> · <span class="tag">{words.reports.reported}</span></> : null}</small>
                <span>{said(l)}</span>
              </li>))}</ol>)}
          {question(r) ?? (
            <div class="report-actions">
              {r.canRemove ? <button class="btn secondary small" type="button" data-report-remove="" onClick={() => setAsking({ id: r.id, what: 'remove' })}>{words.reports.remove}</button> : null}
              {r.about !== null && !r.about.isOwner && !r.about.locked ? <button class="btn secondary small" type="button" data-report-lock="" onClick={() => setAsking({ id: r.id, what: 'lock' })}>{words.reports.lock}</button> : null}
              <button class="btn small" type="button" data-report-done="" onClick={() => setAsking({ id: r.id, what: 'close' })}>{words.reports.close}</button>
            </div>)}
        </article>))}
    </div>
  );
}

/** Settings › Báo cáo, the owner's: what was reported, and what to do about it. */
export function mountReports(root: HTMLElement, api: Api, changed: () => void = () => {}): void {
  mountView(root, <Reports api={api} changed={changed} />);
}
