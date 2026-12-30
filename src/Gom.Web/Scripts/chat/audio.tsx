import type { Attachment } from '../api.js';
import * as icons from '../view/icons.js';
import { formatSize } from '../text.js';
import { say } from '../say.js';
import { isVoice, SOUND_SPEEDS, voiceSeconds } from '../voice.js';

/**
 * A sound file in a message (an attachment the server found to be sound: `audio`): a play button, how far it has played, and a way to
 * save it. The browser's own <audio> plays it, fetched only when played (`?play=true`, a piece at a time); this card is its controls,
 * in Gom's look. Its moving parts change the card itself, not the whole page: a page drawn again keeps playing.
 */

/** A time as a player shows it: "0:07", "3:24", "1:02:03". */
export function clockOf(seconds: number): string {
  const all = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(all / 3600), m = Math.floor((all % 3600) / 60), s = all % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

const parts = (e: Event) => {
  const card = (e.currentTarget as Element).closest<HTMLElement>('[data-audio]')!;
  return { card, sound: card.querySelector('audio')!, seek: card.querySelector<HTMLInputElement>('[data-audio-seek]')!, time: card.querySelector('[data-audio-time]')! };
};

/** Where the card says it is: the bar and "played / length". */
function show(e: Event): void {
  const { card, sound, seek, time } = parts(e);
  const length = Number.isFinite(sound.duration) ? sound.duration : 0;
  seek.value = String(length > 0 ? Math.round((sound.currentTime / length) * 1000) : 0);
  // A voice message says one time: its length, or where it has got to.
  time.textContent = card.hasAttribute('data-voice') ? clockOf(sound.currentTime > 0 ? sound.currentTime : length)
    : `${clockOf(sound.currentTime)} / ${clockOf(length)}`;
}

/** Play or pause; any other sound in the page stops first, so two never play over each other. */
function toggle(e: Event): void {
  const { sound } = parts(e);
  if (!sound.paused) { sound.pause(); return; }
  for (const other of document.querySelectorAll('audio')) if (other !== sound && !other.paused) other.pause();
  void Promise.resolve().then(() => sound.play()).catch(() => undefined);   // one that cannot play it leaves the card as it was; saving still works
}

function seekTo(e: Event): void {
  const { sound, seek } = parts(e);
  if (Number.isFinite(sound.duration) && sound.duration > 0) sound.currentTime = (Number(seek.value) / 1000) * sound.duration;
}

/** The card's speed button: the next speed, for this sound. Kept as the default too, which the browser goes back to when it loads. */
function faster(e: Event): void {
  const { sound } = parts(e);
  const next = SOUND_SPEEDS[(SOUND_SPEEDS.indexOf(sound.defaultPlaybackRate) + 1) % SOUND_SPEEDS.length]!;
  sound.defaultPlaybackRate = next;
  sound.playbackRate = next;
  // Its words are written here and not by the template, so a page drawn again leaves them.
  (e.currentTarget as Element).textContent = `${next}×`;
}

const playing = (on: boolean) => (e: Event) => {
  const { card } = parts(e);
  card.toggleAttribute('data-playing', on);
  if (card.hasAttribute('data-voice')) card.querySelector<HTMLButtonElement>('[data-audio-speed]')!.hidden = !on;
};

// Where it has got to and its speed are written on the elements by the handlers above, so the markup gives only what they start at
// (`defaultValue`, not `value`): a page drawn again leaves them.
/**
 * `src`: what this device opened, of an encrypted chat; `ready` is told of its player. A voice message is a line with its time, and
 * its speed while it plays; it is saved from the message's menu (MED-54).
 */
export const AudioCard = ({ a, src, ready }: { a: Attachment; src?: string; ready?(el: HTMLAudioElement | null): void }) => (
  <div class="audiocard" data-audio={a.id} data-voice={isVoice(a.name) ? '' : undefined}>
    <button class="pb" type="button" data-audio-play="" aria-label={say.chat.playSound(a.name)} onClick={toggle}>
      <span class="when-paused">{icons.play()}</span><span class="when-playing">{icons.pause()}</span></button>
    <div class="mid">
      {isVoice(a.name) ? null : <b>{a.name}</b>}
      <input class="seek" type="range" min="0" max="1000" defaultValue="0" data-audio-seek="" aria-label={say.chat.soundPosition} onInput={seekTo} />
      <small data-audio-time="">{isVoice(a.name) ? clockOf(voiceSeconds(a.size)) : formatSize(a.size)}</small>
    </div>
    <button class="speed" type="button" data-audio-speed="" title={say.chat.soundSpeed} hidden={isVoice(a.name)} onClick={faster}>1×</button>
    {isVoice(a.name) ? null : <a class="ib small" href={src ?? `/api/attachments/${a.id}`} download={a.name} aria-label={say.chat.save} data-file={a.id}>{icons.download()}</a>}
    <audio preload="none" src={src ?? `/api/attachments/${a.id}?play=true`} ref={ready}
      onLoadedMetadata={show} onTimeUpdate={show} onPlay={playing(true)} onPause={playing(false)} onEnded={playing(false)} />
  </div>
);
