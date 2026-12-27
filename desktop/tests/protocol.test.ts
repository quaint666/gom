import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DESKTOP_PROTOCOL, MAX_BADGE, MAX_ID, MAX_NAME, MAX_TEXT, callMessage, helloMessage, openMessage, parseFromPage, settingsMessage, soundMessage } from '../src/protocol.js';

const send = (m: unknown): ReturnType<typeof parseFromPage> => parseFromPage(JSON.stringify(m));

describe('the protocol the page speaks', () => {
  // no requirement: the messages between the page and the app
  it('is the same version as the page\'s (Scripts/desktop.ts)', () => {
    const page = readFileSync(new URL('../../src/Gom.Web/Scripts/desktop.ts', import.meta.url), 'utf8');
    expect(Number(/export const DESKTOP_PROTOCOL = (\d+);/.exec(page)?.[1])).toBe(DESKTOP_PROTOCOL);
    expect(DESKTOP_PROTOCOL).toBe(2);
  });
});

describe('parseFromPage: what the page says', () => {
  // no requirement: the messages between the page and the app
  it('reads each message as the page writes it', () => {
    expect(send({ t: 'hello', v: 1 })).toEqual({ t: 'hello', v: 1 });
    expect(send({ t: 'notify', c: 'c-1', title: 'Minh', body: 'ăn cơm chưa?' })).toEqual({ t: 'notify', c: 'c-1', title: 'Minh', body: 'ăn cơm chưa?' });
    expect(send({ t: 'unread', n: 3 })).toEqual({ t: 'unread', n: 3 });
    // None left: the count has to go again.
    expect(send({ t: 'unread', n: 0 })).toEqual({ t: 'unread', n: 0 });
    expect(send({ t: 'clear', c: 'c-1' })).toEqual({ t: 'clear', c: 'c-1' });
    expect(send({ t: 'set', closeToTray: false })).toEqual({ t: 'set', patch: { closeToTray: false } });
    expect(send({ t: 'set', startAtLogin: true })).toEqual({ t: 'set', patch: { startAtLogin: true } });
    expect(send({ t: 'set', notifications: false, level: 'name' })).toEqual({ t: 'set', patch: { notifications: false, level: 'name' } });
  });

  // no requirement: the messages between the page and the app
  it('is nothing for what is not JSON, not an object, or has no known type', () => {
    for (const m of ['', 'not json', '[]', 'null', '7', '{}', '{"t":5}', '{"t":"who"}']) expect(parseFromPage(m)).toBeNull();
    expect(parseFromPage({ t: 'hello', v: 1 })).toBeNull();   // an object, not the string the page sends
    expect(parseFromPage(undefined)).toBeNull();
  });

  // no requirement: the messages between the page and the app
  it('is nothing for a message missing a part, or with a part of the wrong kind', () => {
    for (const m of [
      { t: 'hello' }, { t: 'hello', v: '1' }, { t: 'hello', v: 1.5 },
      { t: 'notify', c: 'c', title: 'x' }, { t: 'notify', c: 'c', body: 'x' }, { t: 'notify', c: 5, title: 'x', body: 'y' }, { t: 'notify', c: '', title: 'x', body: 'y' },
      { t: 'unread' }, { t: 'unread', n: '3' }, { t: 'unread', n: -1 }, { t: 'unread', n: 1.5 },
      { t: 'clear' }, { t: 'clear', c: 7 },
      { t: 'set' }, { t: 'set', level: 'loud' }, { t: 'set', notifications: 'yes' },
    ]) expect(send(m), JSON.stringify(m)).toBeNull();
  });

  // no requirement: the messages between the page and the app
  it('keeps only the known choices of a set, and the right kind of each', () => {
    expect(send({ t: 'set', notifications: true, level: 'loud', closeToTray: 'no', startAtLogin: 'yes', other: 1 })).toEqual({ t: 'set', patch: { notifications: true } });
  });

  // no requirement: the messages between the page and the app
  it('bounds what it carries', () => {
    expect(MAX_ID).toBe(64);
    expect(MAX_TEXT).toBe(2000);
    expect(MAX_BADGE).toBe(99_999);
    expect(send({ t: 'clear', c: 'x'.repeat(65) })).toBeNull();
    expect(send({ t: 'clear', c: 'x'.repeat(64) })).not.toBeNull();
    expect(send({ t: 'unread', n: 10_000_000 })).toEqual({ t: 'unread', n: 99_999 });
    const note = send({ t: 'notify', c: 'c', title: 'x'.repeat(5000), body: 'y'.repeat(5000) });
    expect(note).toMatchObject({ t: 'notify' });
    if (note?.t === 'notify') { expect(note.title).toHaveLength(2000); expect(note.body).toHaveLength(2000); }
  });
});

describe('what the app says', () => {
  // no requirement: the messages between the page and the app
  it('answers hello with its version and the choices, as the page reads them', () => {
    expect(JSON.parse(helloMessage('3.4.0', { notifications: false, level: 'name', closeToTray: false, startAtLogin: true })))
      .toEqual({ t: 'hello', v: 2, app: '3.4.0', notifications: false, level: 'name', closeToTray: false, startAtLogin: true });
  });

  // no requirement: the messages between the page and the app
  it('says the choices, and a clicked notification', () => {
    expect(JSON.parse(settingsMessage({ notifications: true, level: 'nothing', closeToTray: true, startAtLogin: false }))).toEqual({ t: 'settings', notifications: true, level: 'nothing', closeToTray: true, startAtLogin: false });
    expect(JSON.parse(openMessage('c-1'))).toEqual({ t: 'open', c: 'c-1' });
  });

  it('CAL-12: names the microphone that carries a share\'s sound, and hears that a share ended', () => {
    expect(JSON.parse(soundMessage('Gom-shared-sound'))).toEqual({ t: 'sound', label: 'Gom-shared-sound' });
    expect(parseFromPage(JSON.stringify({ t: 'soundoff' }))).toEqual({ t: 'soundoff' });
  });
});

describe('a call', () => {
  const ringing = { t: 'call', s: 'incoming', name: 'Mẹ', video: false, muted: false };

  it('PLT-22: is read as the page writes it, in each of its three states', () => {
    for (const state of ['incoming', 'active', 'none']) expect(send({ ...ringing, s: state })).toEqual({ ...ringing, s: state });
    expect(send({ ...ringing, video: true, muted: true })).toEqual({ ...ringing, video: true, muted: true });
  });

  it('PLT-22: is nothing with a state it does not know, or a part missing or of the wrong kind', () => {
    for (const bad of [{ ...ringing, s: 'ringing' }, { ...ringing, s: 7 }, { ...ringing, name: 5 }, { ...ringing, video: 'yes' }, { ...ringing, muted: 1 }]) expect(send(bad)).toBeNull();
    for (const missing of ['s', 'name', 'video', 'muted']) expect(send(Object.fromEntries(Object.entries(ringing).filter(([k]) => k !== missing)))).toBeNull();
  });

  it('PLT-22: cuts a very long name', () => {
    expect((send({ ...ringing, name: 'x'.repeat(MAX_NAME + 50) }) as { name: string }).name).toHaveLength(MAX_NAME);
  });

  it('PLT-22: is told to the page as the action the person chose', () => {
    for (const action of ['answer', 'decline', 'mute', 'hangup'] as const) expect(JSON.parse(callMessage(action))).toEqual({ t: 'call', do: action });
  });
});
