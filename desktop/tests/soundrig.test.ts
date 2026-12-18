import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRig, PROBE_MS, SINK, SOURCE, WATCH_MS, type Run } from '../src/soundrig.js';

const node = (id: number, props: Record<string, unknown>) => ({ id, type: 'PipeWire:Interface:Node', info: { props } });
const port = (id: number, owner: number, direction: string, channel: string) =>
  ({ id, type: 'PipeWire:Interface:Port', info: { props: { 'node.id': owner, 'port.direction': direction, 'audio.channel': channel } } });
const graph = (withSink: boolean) => [
  node(70, { 'media.class': 'Stream/Output/Audio', 'application.name': 'mpv', 'application.process.id': 300 }),
  port(701, 70, 'out', 'FL'), port(702, 70, 'out', 'FR'),
  ...(withSink ? [node(90, { 'node.name': SINK }), port(901, 90, 'in', 'FL'), port(902, 90, 'in', 'FR')] : []),
];

/** A stand-in for the sound tools that writes down every call and answers like them. */
function tools(over: { leftover?: string; fail?: string } = {}) {
  const calls: string[] = [];
  let next = 40;
  const run: Run = (file, args) => {
    const line = [file, ...args].join(' ');
    calls.push(line);
    if (over.fail !== undefined && line.startsWith(over.fail)) return Promise.reject(new Error('failed'));
    if (line === 'pactl list short modules') return Promise.resolve(over.leftover ?? '');
    if (line.startsWith('pactl load-module')) return Promise.resolve(`${next++}\n`);
    if (file === 'pw-dump' && args.length === 0) return Promise.resolve(JSON.stringify(graph(calls.some((c) => c.includes('module-null-sink')))));
    return Promise.resolve('');
  };
  return { calls, run };
}

afterEach(() => { vi.useRealTimers(); });

describe('createRig', () => {
  it('CAL-12: makes the sink and its microphone, links the app, and takes it all away on stop', async () => {
    const t = tools();
    const rig = createRig({ run: t.run, own: () => new Set() });
    await rig.start('mpv');
    expect(t.calls.filter((c) => c.startsWith('pactl load-module')).map((c) => c.split(' ')[2])).toEqual(['module-null-sink', 'module-remap-source']);
    expect(t.calls).toContain('pw-link 701 901');
    expect(t.calls).toContain('pw-link 702 902');
    await rig.stop();
    expect(t.calls.filter((c) => c.startsWith('pactl unload-module'))).toEqual(['pactl unload-module 41', 'pactl unload-module 40']);
  });
  // no requirement: taking the sound devices away again
  it('removes a leftover of an earlier run first, and only that', async () => {
    const t = tools({ leftover: `7\tmodule-null-sink\tsink_name=${SINK}\n8\tmodule-null-sink\tsink_name=other\n9\tmodule-remap-source\tsource_name=${SOURCE}` });
    await createRig({ run: t.run, own: () => new Set() }).start('mpv');
    expect(t.calls.filter((c) => c.startsWith('pactl unload-module'))).toEqual(['pactl unload-module 9', 'pactl unload-module 7']);
  });
  it('CAL-12: follows the app: a stream that appears later is linked at the next look', async () => {
    vi.useFakeTimers();
    const t = tools();
    const rig = createRig({ run: t.run, own: () => new Set() });
    await rig.start('mpv');
    const before = t.calls.filter((c) => c.startsWith('pw-dump')).length;
    await vi.advanceTimersByTimeAsync(WATCH_MS * 2);
    expect(t.calls.filter((c) => c.startsWith('pw-dump')).length).toBeGreaterThan(before);
    await rig.stop();
    const after = t.calls.length;
    await vi.advanceTimersByTimeAsync(WATCH_MS * 3);
    expect(t.calls.length).toBe(after);
  });
  // no requirement: asking the sound system
  it('does not look again while a look is still going on', async () => {
    vi.useFakeTimers();
    const t = tools();
    let release: () => void = () => undefined;
    let slow = false;
    let looks = 0;
    const run: Run = (file, args) => (slow && file === 'pw-dump' ? (looks++, new Promise<string>((resolve) => { release = () => resolve('[]'); })) : t.run(file, args));
    const rig = createRig({ run, own: () => new Set() });
    await rig.start('mpv');
    slow = true;
    await vi.advanceTimersByTimeAsync(WATCH_MS * 4);
    expect(looks).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(1);
    await rig.stop();
  });
  // no requirement: taking the sound devices away again
  it('leaves nothing loaded when the second module fails, and says so', async () => {
    const t = tools({ fail: 'pactl load-module module-remap-source' });
    await expect(createRig({ run: t.run, own: () => new Set() }).start('mpv')).rejects.toThrow();
    expect(t.calls).toContain('pactl unload-module 40');
  });
  // no requirement: taking the sound devices away again
  it('removes what an earlier run left, and only that, when asked to clean', async () => {
    const t = tools({ leftover: `7\tmodule-null-sink\tsink_name=${SINK}\n8\tmodule-null-sink\tsink_name=other\n9\tmodule-remap-source\tsource_name=${SOURCE}` });
    await createRig({ run: t.run, own: () => new Set() }).clean();
    expect(t.calls).toEqual(['pactl list short modules', 'pactl unload-module 9', 'pactl unload-module 7']);
  });
  // no requirement: taking the sound devices away again
  it('cleans nothing, and says nothing, when the sound system cannot be asked', async () => {
    const t = tools({ fail: 'pactl list' });
    await expect(createRig({ run: t.run, own: () => new Set() }).clean()).resolves.toBeUndefined();
  });
  // no requirement: asking the sound system
  it('asks the quick questions with a short wait, so a stuck sound system does not hold a share up', async () => {
    const waits: Array<number | undefined> = [];
    const run: Run = (file, args, timeoutMs) => { waits.push(timeoutMs); return tools().run(file, args, timeoutMs); };
    const rig = createRig({ run, own: () => new Set() });
    await rig.available();
    await rig.apps();
    expect(waits).toHaveLength(4);
    expect(waits.every((w) => w === PROBE_MS)).toBe(true);
  });
  // no requirement: asking the sound system
  it('is not available, and lists no apps, when the tools fail', async () => {
    const t = tools({ fail: 'pw-' });
    const rig = createRig({ run: t.run, own: () => new Set() });
    expect(await rig.available()).toBe(false);
    expect(await rig.apps()).toEqual([]);
  });
  it('CAL-12: lists the apps playing, leaving Gom itself out', async () => {
    const t = tools();
    expect(await createRig({ run: t.run, own: () => new Set() }).apps()).toEqual([{ name: 'mpv', streams: [70] }]);
    expect(await createRig({ run: t.run, own: () => new Set([300]) }).apps()).toEqual([]);
  });
});
