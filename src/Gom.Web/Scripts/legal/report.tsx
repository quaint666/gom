import { render } from 'preact';
import { useState } from 'preact/hooks';
import type { Api, Failure, ReportTarget } from '../api.js';
import { limits } from '../limits.js';
import { dismissDialog } from '../motion.js';
import { say } from '../say.js';
import { outside } from '../ui.js';
import { useBusy } from '../view/hooks.js';
import * as icons from '../view/icons.js';
import { ErrorBox } from '../view/ui.js';
import { words } from './words.js';

function ReportDialog({ api, target, done }: { api: Api; target: ReportTarget; done: () => void }) {
  const [note, setNote] = useState('');
  const [block, setBlock] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const { busy, start, stop } = useBusy();
  const close = (): void => dismissDialog(document.querySelector('[data-report]'), done);

  async function onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    if (!start()) return;
    setError(null);
    const { name: _name, canBlock: _canBlock, ...what } = target;
    const result = await api.report({ ...what, ...(note.trim() === '' ? {} : { note }), ...(block ? { block: true } : {}) });
    stop();
    if (result.ok) setSent(true); else setError(result);
  }

  return (
    <dialog class="pcard gdlg" aria-labelledby="report-title" data-report="" data-modal="" onClose={done} onClick={outside(close)}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
      <div class="pcard-head gd-head"><h2 id="report-title">{words.report.title(target.name)}</h2>
        <button class="ib" type="button" data-report-close="" aria-label={say.common.close} onClick={close}>{icons.close()}</button></div>
      <ErrorBox failure={error} />
      {sent ? (
        <>
          <p role="status" data-report-sent="">{words.report.sent}</p>
          <div class="gd-foot"><button class="btn" type="button" data-report-ok="" onClick={close}>{say.common.close}</button></div>
        </>
      ) : (
        <form onSubmit={onSubmit}>
          <p class="hint">{words.report.note}</p>
          {target.messageId === undefined ? null : <p class="hint">{target.sealed ? words.report.wordsOnly : words.report.copyNote}</p>}
          <div class="field">
            <label for="report-note">{words.report.what}</label>
            <div class="input"><textarea id="report-note" rows={3} maxlength={limits().reportNoteChars} value={note} onInput={(e) => setNote(e.currentTarget.value)} /></div>
          </div>
          {target.canBlock ? <label class="tick-row"><input type="checkbox" data-report-block="" checked={block} onChange={(e) => setBlock(e.currentTarget.checked)} /><span>{words.report.block(target.name)}</span></label> : null}
          <div class="gd-foot">
            <button class="btn secondary" type="button" data-report-cancel="" onClick={close}>{say.common.cancel}</button>
            <button class="btn" type="submit" data-report-send="" disabled={busy}>{words.report.send}</button>
          </div>
        </form>)}
    </dialog>
  );
}

/** Opens the report sheet over whatever page is shown. */
export function openReport(api: Api, target: ReportTarget): void {
  const host = document.createElement('div');
  document.body.append(host);
  render(<ReportDialog api={api} target={target} done={() => { render(null, host); host.remove(); }} />, host);
  host.querySelector('dialog')?.showModal?.();
}
