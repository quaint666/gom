import { describe, expect, it, vi } from 'vitest';
import { createShareSound, SOUND_FROM } from '../src/sharesound.js';
import { SOURCE_LABEL, type Rig } from '../src/soundrig.js';

function setup(over: { available?: boolean; apps?: { name: string; streams: number[] }[]; pick?: string | null; startFails?: boolean } = {}) {
  const calls: string[] = [];
  const rig: Rig = {
    available: () => { calls.push('available'); return Promise.resolve(over.available ?? true); },
    apps: () => { calls.push('apps'); return Promise.resolve(over.apps ?? [{ name: 'mpv', streams: [1] }]); },
    start: (app) => { calls.push(`start ${app}`); return over.startFails ? Promise.reject(new Error('x')) : Promise.resolve(); },
    stop: () => { calls.push('stop'); return Promise.resolve(); },
    clean: () => { calls.push('clean'); return Promise.resolve(); },
  };
  const send = vi.fn();
  const choose = vi.fn((apps: { id: string }[]) => Promise.resolve(over.pick === undefined ? apps[0]!.id : over.pick));
  const sound = createShareSound({ rig, choose, send });
  sound.pageSays(SOUND_FROM);
  return { sound, calls, send, choose };
}

describe('createShareSound', () => {
  it('CAL-12: asks which app, starts it, and tells the page the microphone\'s label', async () => {
    const t = setup();
    await t.sound.offer();
    expect(t.choose).toHaveBeenCalledWith([{ id: 'mpv', name: 'mpv', kind: 'window', thumbnail: '' }]);
    expect(t.calls).toContain('start mpv');
    expect(JSON.parse(t.send.mock.calls[0]![0] as string)).toEqual({ t: 'sound', label: SOURCE_LABEL });
  });
  // no requirement: the share of one app's sound where it cannot work
  it('asks nothing of a page that speaks an older protocol', async () => {
    const t = setup();
    t.sound.pageSays(SOUND_FROM - 1);
    await t.sound.offer();
    expect(t.choose).not.toHaveBeenCalled();
    expect(t.calls).not.toContain('start mpv');
  });
  // no requirement: the share of one app's sound where it cannot work
  it('asks nothing when the tools are missing or no app is playing', async () => {
    for (const over of [{ available: false }, { apps: [] }]) {
      const t = setup(over);
      await t.sound.offer();
      expect(t.choose).not.toHaveBeenCalled();
      expect(t.send).not.toHaveBeenCalled();
    }
  });
  it('CAL-12: shares no sound when none is chosen, and takes away what an earlier share had', async () => {
    const t = setup({ pick: null });
    await t.sound.offer();
    expect(t.calls[0]).toBe('stop');
    expect(t.calls.some((c) => c.startsWith('start'))).toBe(false);
    expect(t.send).not.toHaveBeenCalled();
  });
  it('CAL-12: ignores an answer that is not an app that was offered', async () => {
    const t = setup({ pick: 'something else' });
    await t.sound.offer();
    expect(t.calls.some((c) => c.startsWith('start'))).toBe(false);
  });
  it('CAL-12: tells the page nothing when starting fails', async () => {
    const t = setup({ startFails: true });
    await expect(t.sound.offer()).rejects.toThrow();
    expect(t.send).not.toHaveBeenCalled();
  });
  // no requirement: taking the sound devices away again
  it('cleans up what an earlier run left, once asked', async () => {
    const t = setup();
    await t.sound.clean();
    expect(t.calls).toEqual(['clean']);
  });
  // no requirement: taking the sound devices away again
  it('stops the rig on stop', async () => {
    const t = setup();
    await t.sound.stop();
    expect(t.calls).toEqual(['stop']);
  });
});
