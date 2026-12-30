/**
 * Videos, sounds and files of encrypted chats: nothing of one is fetched until the person asks, then this device opens all of it
 * (e2e/files.ts) and plays it, or saves it, from what it opened. The server is never asked to show or serve one.
 */
import { isAppFile } from '../appfiles.js';
import type { Attachment, HeldAttachment } from '../api.js';
import type { Opened, SealedFiles } from '../e2e/files.js';
import { say } from '../say.js';
import { formatSize } from '../text.js';
import * as icons from '../view/icons.js';
import { isVoice, voiceSeconds } from '../voice.js';
import { AudioCard, clockOf } from './audio.js';
import { playLength } from './model.js';
import { Playable } from './playable.js';
import { cannotOpen, openingWords, pictureProps } from './picture.js';

/** A name that says it is a sound: drawn as one before it is opened. Its first bytes decide what it is (E2E-5). */
const SOUND = /\.(mp3|m4a|aac|ogg|oga|opus|flac|wav)$/i;

/** Opens it and saves a copy under its name; the copy is the person's (E2E-80). */
export async function saveSealed(files: SealedFiles, a: Attachment): Promise<void> {
  const opened = await files.open(a as HeldAttachment);
  if (!opened) return;
  const link = document.createElement('a');
  link.href = opened.url;
  link.download = a.name;
  link.click();
}

/** What a tap on play asked for, played once it is there: a card drawn again later stays quiet. */
const wanted = new Set<string>();
const play = (id: string) => (el: HTMLMediaElement | null): void => {
  if (el !== null && wanted.delete(id)) void Promise.resolve().then(() => el.play()).catch(() => undefined);
};

const card = (files: SealedFiles, a: Attachment, opened: Opened | null | undefined, ask: (a: Attachment) => void, note?: string) => {
  const app = isAppFile(a.name);
  const button = (
    <button key={a.id} class="filecard" type="button" data-file={a.id} data-app-file={app ? '' : undefined} disabled={opened === null}
      onClick={() => { if (app) ask(a); else void saveSealed(files, a); }}>{icons.file()}
      <span class="fi"><b>{a.name}</b><small>{opened === null ? say.chat.opening : note ?? formatSize(a.size)}</small></span>{icons.download()}</button>
  );
  return app ? <div key={a.id}>{button}<p class="appwarn" data-app-file-warning="">{icons.alert()}<span>{say.chat.appFileWarning}</span></p></div> : button;
};

/** A file, or a sound: a sound is played here once opened. `ask`: asks before an app file is saved (MED-7). */
export function sealedFile(files: SealedFiles, a: HeldAttachment, ask: (a: Attachment) => void) {
  const opened = files.opened(a);
  if (opened === false) return cannotOpen(a);
  if (opened?.type.startsWith('audio/')) return <AudioCard key={a.id} a={a} src={opened.url} ready={play(a.id)} />;
  if (opened || !SOUND.test(a.name)) return card(files, a, opened, ask);
  return (
    <button key={a.id} class="filecard" type="button" data-sound={a.id} disabled={opened === null} aria-label={say.chat.playSound(a.name)}
      onClick={() => { wanted.add(a.id); void files.open(a); }}>{icons.play()}
      <span class="fi">{isVoice(a.name) ? null : <b>{a.name}</b>}<small>{opened === null ? say.chat.opening
        : isVoice(a.name) ? clockOf(voiceSeconds(a.size)) : a.durationMs ? playLength(a.durationMs) : formatSize(a.size)}</small></span></button>
  );
}

/** A video: its still picture with a play button, then the player. `ref` keeps its place while it loads (MED-15). `extra`: the viewer's own class. */
export function sealedVideo(files: SealedFiles, a: HeldAttachment, ask: (a: Attachment) => void, ref?: (el: HTMLElement | null) => void, extra = '') {
  // In the viewer it takes the slide as a picture there does.
  const frame = extra === '' ? 'vid' : 'vslide-media';
  const opened = files.opened(a);
  if (opened === false) return cannotOpen(a);
  const poster = files.url(a, true);
  if (opened) {
    // What is not a video by its first bytes is only saved.
    if (opened.type !== 'video/mp4') return card(files, a, opened, ask, say.chat.videoCannotPlay);
    return (
      <Playable key={a.id} instead={() => card(files, a, opened, ask, say.chat.videoCannotPlay)}>{(watch) => (
        <div class={frame} data-video={a.id}>
          <video class={extra} controls playsinline src={opened.url} poster={poster || undefined} width={a.width ?? undefined} height={a.height ?? undefined}
            aria-label={say.chat.videoLabel(a.name, playLength(a.durationMs))} ref={(el) => { ref?.(el); play(a.id)(el); }} {...watch} /></div>)}</Playable>
    );
  }
  return (
    <div key={a.id} class={frame} data-video={a.id}>
      <button class="pic-open" type="button" data-play={a.id} disabled={opened === null} aria-label={say.chat.videoLabel(a.name, playLength(a.durationMs))}
        onClick={() => { wanted.add(a.id); void files.open(a); }}>
        {poster === false ? icons.film() : <img {...pictureProps(poster, '', extra)} width={a.width ?? undefined} height={a.height ?? undefined} ref={ref} />}
        <span class="tray-play" aria-hidden="true">{icons.play()}</span>{openingWords(opened === null ? null : '')}</button>
    </div>
  );
}
