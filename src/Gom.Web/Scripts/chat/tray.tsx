import type { Attachment, ErrorCode } from '../api.js';
import * as icons from '../view/icons.js';
import { isSealed, pictureProps, pictureSrc } from './picture.js';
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

/** A picture that is drawn again here before it goes: one nothing else can take the location out of. */
const isRedrawnPicture = (file: File): boolean => /^image\/(avif|hei|tiff)/.test(file.type) || /\.(avif|hei[cf]|tiff?)$/i.test(file.name);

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
  /** An encrypted conversation: what is chosen is sealed on this device. */
  sealed(conversation: string): boolean;
  thread(conversation: string): Thread;
  note(words: string): void;
  post(conversation: string, what: { body: string; attachments: Attachment[] }): Promise<void>;
  signIn(): void;
}

/** The pictures and files chosen for the next message: going up, being made smaller, failing and trying again. */
export function createTray(page: Page, chat: TrayContext) {
  const { api, deps } = page;
  let trayKey = 0;

  const preview = (a: Attachment, name: string) => {
    const src = pictureSrc(deps.files, a, true);
    return src === false ? <div class="tray-file">{icons.file()}<span>{name}</span></div> : <img {...pictureProps(src, name)} />;
  };
  /** Whether what goes up now is sealed here first. */
  const sealing = (): boolean => { const id = chat.openId(); return id !== null && chat.sealed(id); };

  /** What is chosen for the next message, above the box where it is written. */
  const trayView = (t: Thread) => t.tray.length === 0 ? null : (
    <div class="atray" role="group" aria-label={say.chat.tray} data-tray="">
      {t.tray.map((i) => (
        <div key={i.key} class={`tray-item ${i.state}`} data-tray-item={i.key}>
          {i.state === 'done' && i.attachment?.kind === 'image' ? preview(i.attachment, i.name)
            : i.preview !== undefined ? <><img src={i.preview} alt={i.name} /><span class="tray-play" aria-hidden="true">{icons.play()}</span></>
            : <div class="tray-file">{icons.file()}<span>{i.name}</span></div>}
          {i.state === 'uploading' && i.progress === 0 && sealing() ? <span class="tray-sealing">{say.chat.sealing}</span> : null}
          {i.state === 'converting' ? <progress max={1} value={i.progress} aria-label={say.chat.preparingVideo(i.name)} data-tray-converting="" /> : null}
          {i.state === 'uploading' || i.state === 'waiting' ? <progress max={1} value={i.state === 'waiting' ? 0 : i.progress} aria-label={say.chat.uploading(i.name)} /> : null}
          {i.state === 'failed' ? <div class="tray-err" role="alert">{i.error ? errorText(i.error) : say.chat.uploadFailed}
            <button class="btn secondary small" type="button" data-tray-retry="" onClick={() => retryTray(i.key)}>{say.common.retry}</button></div> : null}
          <button class="ib tray-x" type="button" data-tray-remove="" aria-label={say.chat.removeFile(i.name)} onClick={() => { t.tray = t.tray.filter((x) => x.key !== i.key); }}>{icons.close()}</button>
        </div>))}
    </div>
  );

  /** Puts what was chosen, pasted or dropped in the tray and starts sending it up. */
  function addFiles(id: string, files: File[]): void {
    const t = chat.thread(id);
    if (t.editing !== null || files.length === 0) return;
    const most = limits().attachments;
    const room = most - t.tray.length;
    t.tray = [...t.tray, ...files.slice(0, Math.max(0, room)).map((file): TrayItem => ({ key: ++trayKey, name: file.name || say.chat.fileFallbackName, file, state: 'waiting', progress: 0 }))];
    if (files.length > room) { chat.note(tooManyAttachments(most)); }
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
      void uploadOne(id, t, next.key);
    }
  }

  /** The item as it is now, or undefined once it was taken out. */
  const held = (t: Thread, key: number): Readonly<TrayItem> | undefined => t.tray.find((i) => i.key === key);

  /** Puts the changed item in the old one's place. One taken out stays out. */
  const change = (t: Thread, key: number, changes: Partial<TrayItem>): void => { t.tray = t.tray.map((i) => i.key === key ? { ...i, ...changes } : i); };

  /**
   * Progress for a tray item: the bar moves in steps of a twentieth. Each step draws the whole page again, and an upload or a video being
   * made smaller reports far more often than that.
   */
  const progressOf = (t: Thread, key: number) => (fraction: number): void => {
    const was = held(t, key);
    // Only a new step is kept, as each is one drawing of the page.
    if (was === undefined || Math.floor(fraction * PROGRESS_STEPS) === Math.floor(was.progress * PROGRESS_STEPS)) return;
    change(t, key, { progress: fraction });
  };

  async function uploadOne(id: string, t: Thread, key: number): Promise<void> {
    const chosen = held(t, key)!;
    if (!chosen.prepared && (isVideoFile(chosen.file!) || isRedrawnPicture(chosen.file!))) {
      change(t, key, { state: 'converting', progress: 0 });
      if (!await (isVideoFile(chosen.file!) ? prepare(t, key) : pass(t, key, chosen.file!, 'invalid_image'))) { pumpTray(id); return; }
      if (held(t, key) === undefined) { pumpTray(id); return; }
    }
    change(t, key, { state: 'uploading', progress: 0 });
    const { file, poster } = held(t, key)!;
    const result = await api.upload(id, file!, progressOf(t, key), poster);
    const item = held(t, key);
    if (item === undefined) { pumpTray(id); return; }   // taken out while it was going up
    // A video's still picture follows it; without one it still plays (it shows nothing until then). A sealed one went with its video.
    if (result.ok && result.data.kind === 'video' && item.poster && !isSealed(result.data)) await api.setPoster(result.data.id, item.poster);
    if (result.ok && item.voice) {
      t.tray = t.tray.filter((x) => x.key !== key);
      pumpTray(id);
      await chat.post(id, { body: '', attachments: [result.data] });
      return;
    }
    if (result.ok) change(t, key, { state: 'done', attachment: result.data, file: null, error: undefined });
    else if (result.error === 'unauthorized') { chat.signIn(); return; }
    else change(t, key, { state: 'failed', error: result });
    pumpTray(id);
  }

  const refuse = (t: Thread, key: number, error: ErrorCode, changes: Partial<TrayItem> = {}): false => {
    change(t, key, { state: 'failed', error: { ok: false, status: 422, error }, ...changes });
    return false;
  };

  /** The file as it may go (asSent). False when it failed. */
  async function pass(t: Thread, key: number, file: File, refusal: ErrorCode): Promise<boolean> {
    let clean: File | null;
    try { clean = deps.asSent ? await deps.asSent(file) : file; } catch { return refuse(t, key, 'network'); }
    if (clean === null) return refuse(t, key, refusal);
    change(t, key, { prepared: true, file: clean });
    return true;
  }

  /**
   * Makes a picked video smaller on this device, once, to fit the limit. When this device cannot, or the video is too long to fit, it
   * goes as it is if it is within the limit (the server keeps it as a video when it is an MP4, as a file when not); over the limit it
   * fails here, before any upload, saying which of the two it was. One that is not an MP4 goes only as a clean copy (SEC-30).
   * False when it failed.
   */
  async function prepare(t: Thread, key: number): Promise<boolean> {
    const original = held(t, key)!.file!;
    let ready: PreparedVideo | 'too_long' | null = null;
    try { ready = await deps.prepareVideo?.(original, progressOf(t, key), limits().videoBytes) ?? null; } catch { ready = null; }
    const tooLong = ready === 'too_long';
    if (ready === 'too_long') ready = null;
    let file = ready === null ? original : new File([ready.video], mp4Name(original.name), { type: 'video/mp4' });
    // Encoding can make a small video bigger: one that only fits as it was goes as it was.
    if ((ready === null || file.size > limits().videoBytes) && original.size <= limits().videoBytes) {
      if (!await pass(t, key, original, 'location_stays')) return false;
      file = held(t, key)?.file ?? original;
    }
    const preview = ready?.poster ? await asDataUrl(ready.poster) : undefined;
    if (file.size > limits().videoBytes) {
      // A retry tries the device again.
      change(t, key, { state: 'failed', error: { ok: false, status: 413, error: tooLong ? 'video_too_large' : 'video_cannot_shrink' }, file: original, prepared: false, ...(preview === undefined ? {} : { preview }) });
      return false;
    }
    change(t, key, { prepared: true, file, poster: ready?.poster ?? null, ...(preview === undefined ? {} : { preview }) });
    return true;
  }

  function retryTray(key: number): void {
    const t = chat.openId();
    const item = t === null ? undefined : held(chat.thread(t), key);
    if (t === null || item === undefined || item.file === null) return;
    change(chat.thread(t), key, { state: 'waiting', error: undefined });
    pumpTray(t);
  }

  return {
    view: trayView,
    add: addFiles,
    paste: onPaste,
    /** A voice message goes up like any file and is sent once it is up. */
    voice(conversation: string, name: string, file: File): void {
      const t = chat.thread(conversation);
      t.tray = [...t.tray, { key: ++trayKey, name, file, state: 'waiting', progress: 0, voice: true }];
      pumpTray(conversation);
    },
  };
}
