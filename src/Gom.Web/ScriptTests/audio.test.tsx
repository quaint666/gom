import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioCard, clockOf } from '../Scripts/chat/audio.js';
import { flush } from './helpers.js';

const song = { id: 'a1', kind: 'file' as const, name: 'Bai-hat-ru-con.mp3', size: 4_300_000, width: null, height: null, audio: true };
let host: HTMLElement;
/** jsdom plays nothing: play and pause are counted, and the time and length are set by hand. */
const media = { play: vi.fn(), pause: vi.fn() };
beforeEach(() => {
  host = document.createElement('div'); document.body.replaceChildren(host);
  media.play.mockReset(); media.pause.mockReset();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) { media.play(this); return Promise.resolve(); });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) { media.pause(this); });
});
afterEach(() => { vi.restoreAllMocks(); });

const set = (el: HTMLMediaElement, props: Partial<Record<'paused' | 'duration' | 'currentTime', number | boolean>>) => {
  for (const [k, v] of Object.entries(props)) Object.defineProperty(el, k, { value: v, configurable: true, writable: true });
};

describe('a sound file in a message', () => {
  it('MED-10: shows its name and size, and fetches nothing until played, then plays it from ?play=true', async () => {
    render(<AudioCard a={song} />, host);
    const sound = host.querySelector('audio')!;
    expect(host.querySelector('b')!.textContent).toBe('Bai-hat-ru-con.mp3');
    expect(host.querySelector('[data-audio-time]')!.textContent).toBe('4,1 MB');
    expect(sound.getAttribute('preload')).toBe('none');
    expect(sound.getAttribute('src')).toBe('/api/attachments/a1?play=true');
    expect(host.querySelector('a[download]')!.getAttribute('href')).toBe('/api/attachments/a1');   // still saved as a file
    set(sound, { paused: true });
    host.querySelector<HTMLButtonElement>('[data-audio-play]')!.click();
    await flush();
    expect(media.play).toHaveBeenCalledWith(sound);
  });

  it('MED-10: stops any other sound first, so two never play over each other, and pauses on a second press', async () => {
    render(<><AudioCard a={song} /><AudioCard a={{ ...song, id: 'a2' }} /></>, host);
    const [first, second] = [...host.querySelectorAll('audio')];
    set(first!, { paused: false }); set(second!, { paused: true });
    host.querySelectorAll<HTMLButtonElement>('[data-audio-play]')[1]!.click();
    await flush();
    expect(media.pause).toHaveBeenCalledWith(first);
    expect(media.play).toHaveBeenCalledWith(second);
    set(second!, { paused: false });
    host.querySelectorAll<HTMLButtonElement>('[data-audio-play]')[1]!.click();
    expect(media.pause).toHaveBeenCalledWith(second);
  });

  it('MED-10: shows how far it has played, moves when the bar is dragged, and shows a pause button while it plays', () => {
    render(<AudioCard a={song} />, host);
    const sound = host.querySelector('audio')!;
    set(sound, { duration: 204, currentTime: 72 });
    sound.dispatchEvent(new Event('timeupdate'));
    expect(host.querySelector('[data-audio-time]')!.textContent).toBe('1:12 / 3:24');
    const seek = host.querySelector<HTMLInputElement>('[data-audio-seek]')!;
    expect(seek.value).toBe('353');
    seek.value = '500'; seek.dispatchEvent(new Event('input'));
    expect(sound.currentTime).toBe(102);
    const card = host.querySelector('[data-audio]')!;
    sound.dispatchEvent(new Event('play'));
    expect(card.hasAttribute('data-playing')).toBe(true);
    sound.dispatchEvent(new Event('ended'));
    expect(card.hasAttribute('data-playing')).toBe(false);
  });

  it('MED-10: keeps where it has got to and its speed when the page is drawn again', () => {
    render(<AudioCard a={song} />, host);
    const sound = host.querySelector('audio')!;
    set(sound, { duration: 204, currentTime: 72 });
    sound.dispatchEvent(new Event('timeupdate'));
    host.querySelector<HTMLButtonElement>('[data-audio-speed]')!.click();
    render(<AudioCard a={{ ...song }} />, host);
    expect(host.querySelector('[data-audio-time]')!.textContent).toBe('1:12 / 3:24');
    expect(host.querySelector<HTMLInputElement>('[data-audio-seek]')!.value).toBe('353');
    expect(host.querySelector('[data-audio-speed]')!.textContent).toBe('1.5×');
  });

  it('MED-10: writes times as a player does', () => {
    expect([clockOf(0), clockOf(7.9), clockOf(204), clockOf(3723), clockOf(Number.NaN)]).toEqual(['0:00', '0:07', '3:24', '1:02:03', '0:00']);
  });
});

describe('a sound card\'s speed', () => {
  it('MED-10: goes round 1, 1.5 and 2, and is kept for when the sound loads', () => {
    const host = document.createElement('div');
    render(<AudioCard a={{ id: 's1', kind: 'file', name: 'Ghi âm.wav', size: 4, width: null, height: null, audio: true }} />, host);
    const button = host.querySelector<HTMLButtonElement>('[data-audio-speed]')!;
    const sound = host.querySelector('audio')!;
    const seen = [1, 2, 3].map(() => { button.click(); return [button.textContent, sound.playbackRate, sound.defaultPlaybackRate]; });
    expect(seen).toEqual([['1.5×', 1.5, 1.5], ['2×', 2, 2], ['1×', 1, 1]]);
  });
});
