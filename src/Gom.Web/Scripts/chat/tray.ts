import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import type { Attachment } from '../api.js';
import * as icons from '../icons.js';
import { limits } from '../limits.js';
import { say } from '../say.js';
import { errorText, tooManyAttachments } from '../text.js';
import type { Page } from './page.js';
import type { Thread, TrayItem } from './store.js';

/** How many uploads go up at the same time. */
const UPLOADS_AT_ONCE = 2;
/** How many steps a tray item's progress bar moves in (each step is one drawing of the page). */
const PROGRESS_STEPS = 20;

/** A video picked on this device made ready to send: an MP4 Gom plays everywhere, and its first picture. */
export interface PreparedVideo { video: Blob; poster: Blob | null }

/** Whether a picked file is a video, by its type or, when the device gives none, its name. */
export const isVideoFile = (file: File): boolean => file.type.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv|3gp)$/i.test(file.name);

/** A small picture made on this device, as an address the page may show (the page's policy allows data: pictures). */
const asDataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** "clip.mov" sent as "clip.mp4": the name says what it now is. */
const mp4Name = (name: string): string => `${(name || 'video').replace(/\.[^./]*$/, '')}.mp4`;

/** What the tray needs from the page around it. */
export interface TrayContext {
  openId(): string | null;
  thread(conversation: string): Thread;
  note(words: string): void;
  post(conversation: string, what: { body: string; attachments: Attachment[] }): Promise<void>;
  signIn(): void;
}

/** The pictures and files chosen for the next message: going up, being made smaller, failing and trying again. */
export function createTray(page: Page, chat: TrayContext) {
  const { api, deps, update } = page;
  let trayKey = 0;

  /** What is chosen for the next message, above the box where it is written. */
  const trayView = (t: Thread) => t.tray.length === 0 ? nothing : html`
    <div class="atray" role="group" aria-label=${say.chat.tray} data-tray>
      ${repeat(t.tray, (i) => i.key, (i) => html`
        <div class=${`tray-item ${i.state}`} data-tray-item=${i.key}>
          ${i.state === 'done' && i.attachment?.kind === 'image' ? html`<img src=${`/api/attachments/${i.attachment.id}/thumb`} alt=${i.name}>`
            : i.preview !== undefined ? html`<img src=${i.preview} alt=${i.name}><span class="tray-play" aria-hidden="true">${icons.play()}</span>`
            : html`<div class="tray-file">${icons.file()}<span>${i.name}</span></div>`}
          ${i.state === 'converting' ? html`<progress max="1" value=${i.progress} aria-label=${say.chat.preparingVideo(i.name)} data-tray-converting></progress>` : nothing}
          ${i.state === 'uploading' || i.state === 'waiting' ? html`<progress max="1" value=${i.state === 'waiting' ? 0 : i.progress} aria-label=${say.chat.uploading(i.name)}></progress>` : nothing}
          ${i.state === 'failed' ? html`<div class="tray-err" role="alert">${i.error ? errorText(i.error) : say.chat.uploadFailed}
            <button class="btn secondary small" type="button" data-tray-retry @click=${() => retryTray(i)}>${say.common.retry}</button></div>` : nothing}
          <button class="ib tray-x" type="button" data-tray-remove aria-label=${say.chat.removeFile(i.name)} @click=${() => { t.tray = t.tray.filter((x) => x !== i); update(); }}>${icons.close()}</button>
        </div>`)}
    </div>`;

  /** Puts what was chosen, pasted or dropped in the tray and starts sending it up. */
  function addFiles(id: string, files: File[]): void {
    const t = chat.thread(id);
    if (t.editing !== null || files.length === 0) return;
    const most = limits().attachments;
    const room = most - t.tray.length;
    for (const file of files.slice(0, Math.max(0, room))) t.tray.push({ key: ++trayKey, name: file.name || say.chat.fileFallbackName, file, state: 'waiting', progress: 0 });
    if (files.length > room) { chat.note(tooManyAttachments(most)); }
    update();
    pumpTray(id);
  }

  function onPaste(e: ClipboardEvent): void {
    const files = [...(e.clipboardData?.files ?? [])];
    const open = chat.openId();
    if (files.length === 0 || open === null) return;   // text pastes as text
    e.preventDefault();
    addFiles(open, files);
  }

  /** Keeps a couple of uploads going until every waiting one has gone up (or failed). */
  function pumpTray(id: string): void {
    const t = chat.thread(id);
    for (;;) {
      if (t.tray.filter((i) => i.state === 'uploading' || i.state === 'converting').length >= UPLOADS_AT_ONCE) return;
      const next = t.tray.find((i) => i.state === 'waiting');
      if (next === undefined) return;
      void uploadOne(id, t, next);
    }
  }

  /**
   * Progress for a tray item: the bar moves in steps of a twentieth. Each step draws the whole page again (every message on screen),
   * and an upload or a video being made smaller reports far more often than that.
   */
  const progressOf = (item: TrayItem) => (fraction: number): void => {
    const step = Math.floor(fraction * PROGRESS_STEPS);
    const was = Math.floor(item.progress * PROGRESS_STEPS);
    item.progress = fraction;
    if (step !== was) update();
  };

  async function uploadOne(id: string, t: Thread, item: TrayItem): Promise<void> {
    if (!item.prepared && isVideoFile(item.file!)) {
      if (!await prepare(item)) { pumpTray(id); return; }
      if (!t.tray.includes(item)) { pumpTray(id); return; }
    }
    item.state = 'uploading';
    item.progress = 0;
    update();
    const result = await api.upload(id, item.file!, progressOf(item));
    if (!t.tray.includes(item)) { pumpTray(id); return; }   // taken out while it was going up
    // A video's still picture follows it; without one it still plays (it shows nothing until then).
    if (result.ok && result.data.kind === 'video' && item.poster) await api.setPoster(result.data.id, item.poster);
    if (result.ok && item.voice) {
      t.tray = t.tray.filter((x) => x !== item);
      update();
      pumpTray(id);
      await chat.post(id, { body: '', attachments: [result.data] });
      return;
    }
    if (result.ok) { item.state = 'done'; item.attachment = result.data; item.file = null; delete item.error; }
    else if (result.error === 'unauthorized') { chat.signIn(); return; }
    else { item.state = 'failed'; item.error = result; }
    update();
    pumpTray(id);
  }

  /**
   * Makes a picked video smaller on this device, once, to fit the limit. When this device cannot, or the video is too long to fit, it
   * goes as it is if it is within the limit (the server keeps it as a video when it is an MP4, as a file when not); over the limit it
   * fails here, before any upload.
   * False when it failed.
   */
  async function prepare(item: TrayItem): Promise<boolean> {
    const original = item.file!;
    item.state = 'converting';
    item.progress = 0;
    update();
    let ready: PreparedVideo | null = null;
    try { ready = await deps.prepareVideo?.(original, progressOf(item), limits().videoBytes) ?? null; } catch { ready = null; }
    item.prepared = true;
    if (ready !== null) {
      item.file = new File([ready.video], mp4Name(original.name), { type: 'video/mp4' });
      item.poster = ready.poster;
      if (ready.poster !== null) item.preview = await asDataUrl(ready.poster);
    }
    if (item.file!.size > limits().videoBytes) {
      item.state = 'failed';
      item.error = { ok: false, status: 413, error: 'video_too_large' };
      item.file = original;
      item.prepared = false;   // a retry tries the device again
      update();
      return false;
    }
    return true;
  }

  function retryTray(item: TrayItem): void {
    if (item.file === null) return;
    item.state = 'waiting'; delete item.error;
    update();
    const open = chat.openId();
    if (open !== null) pumpTray(open);
  }

  return {
    view: trayView,
    add: addFiles,
    paste: onPaste,
    /** A voice message goes up like any file and is sent once it is up. */
    voice(conversation: string, name: string, file: File): void {
      chat.thread(conversation).tray.push({ key: ++trayKey, name, file, state: 'waiting', progress: 0, voice: true });
      update();
      pumpTray(conversation);
    },
  };
}
