import { describe, expect, it } from 'vitest';
import { appsPlaying, leftoverModules, linksToMake } from '../src/sound.js';

const node = (id: number, props: Record<string, unknown>) => ({ id, type: 'PipeWire:Interface:Node', info: { props } });
const stream = (id: number, name: string, pid: number) => node(id, { 'media.class': 'Stream/Output/Audio', 'application.name': name, 'application.process.id': pid });
const port = (id: number, owner: number, direction: 'in' | 'out', channel: string) =>
  ({ id, type: 'PipeWire:Interface:Port', info: { props: { 'node.id': owner, 'port.direction': direction, 'audio.channel': channel } } });
const link = (id: number, out: number, into: number) => ({ id, type: 'PipeWire:Interface:Link', info: { 'output-port-id': out, 'input-port-id': into, props: {} } });

// A browser (node 70) playing to the speakers (node 62), and Gom's capture sink (node 90) with a left and a right input.
const dump = [
  node(62, { 'media.class': 'Audio/Sink', 'node.name': 'speakers' }),
  node(90, { 'media.class': 'Audio/Sink', 'node.name': 'gom_share' }),
  stream(70, 'Firefox', 100), stream(71, 'Firefox', 100), stream(72, 'Gom', 200), stream(73, 'mpv', 300),
  port(701, 70, 'out', 'FL'), port(702, 70, 'out', 'FR'), port(901, 90, 'in', 'FL'), port(902, 90, 'in', 'FR'),
  link(5, 701, 36),
];

describe('appsPlaying', () => {
  // no requirement: reading the sound system's listing
  it('lists each app once with all its streams, by name, and leaves Gom itself out', () => {
    expect(appsPlaying(dump, new Set([200]))).toEqual([{ name: 'Firefox', streams: [70, 71] }, { name: 'mpv', streams: [73] }]);
  });
  // no requirement: reading the sound system's listing
  it('lists Gom like any other app when its process is not known', () => {
    expect(appsPlaying(dump, new Set()).map((a) => a.name)).toEqual(['Firefox', 'Gom', 'mpv']);
  });
  // no requirement: reading the sound system's listing
  it('sorts by name whatever order the dump has', () => {
    const jumbled = [stream(1, 'zoom', 1), stream(2, 'Audacity', 2), stream(3, 'mpv', 3)];
    expect(appsPlaying(jumbled, new Set()).map((a) => a.name)).toEqual(['Audacity', 'mpv', 'zoom']);
  });
  // no requirement: reading the sound system's listing
  it('falls back to the node name, and skips a stream with no name at all', () => {
    const odd = [node(1, { 'media.class': 'Stream/Output/Audio', 'node.name': 'player' }), node(2, { 'media.class': 'Stream/Output/Audio' })];
    expect(appsPlaying(odd, new Set())).toEqual([{ name: 'player', streams: [1] }]);
  });
  // no requirement: reading the sound system's listing
  it('is empty for anything that is not a dump', () => {
    for (const bad of [null, 'x', {}, [1, 'a', null, { id: 'x' }]]) expect(appsPlaying(bad, new Set())).toEqual([]);
  });
});

describe('linksToMake', () => {
  // no requirement: reading the sound system's listing
  it('links left to left and right to right, and not what is already linked', () => {
    expect(linksToMake(dump, [70], 'gom_share')).toEqual([[701, 901], [702, 902]]);
  });
  // no requirement: reading the sound system's listing
  it('makes no link twice', () => {
    const done = [...dump, link(6, 701, 901)];
    expect(linksToMake(done, [70], 'gom_share')).toEqual([[702, 902]]);
  });
  // no requirement: reading the sound system's listing
  it('sends a port with no channel to the first input', () => {
    const mono = [...dump, port(731, 73, 'out', '')];
    expect(linksToMake(mono, [73], 'gom_share')).toEqual([[731, 901]]);
  });
  // no requirement: reading the sound system's listing
  it('makes nothing when the sink or the stream is not there yet', () => {
    expect(linksToMake(dump, [70], 'missing')).toEqual([]);
    expect(linksToMake(dump, [999], 'gom_share')).toEqual([]);
    expect(linksToMake(null, [70], 'gom_share')).toEqual([]);
  });
});

describe('leftoverModules', () => {
  const listing = [
    '3\tmodule-null-sink\tsink_name=gom_share sink_properties=device.description=x',
    '4\tmodule-remap-source\tmaster=gom_share.monitor source_name=gom_share_sound',
    '5\tmodule-null-sink\tsink_name=other',
    '6\tmodule-loopback\tsource=gom_share_soundtrack',
    'junk', '',
  ].join('\n');
  // no requirement: reading the sound system's listing
  it('takes only modules that carry one of the names exactly', () => {
    expect(leftoverModules(listing, ['sink_name=gom_share', 'source_name=gom_share_sound'])).toEqual([3, 4]);
  });
  // no requirement: reading the sound system's listing
  it('takes none from an empty or odd listing', () => {
    expect(leftoverModules('', ['sink_name=gom_share'])).toEqual([]);
    expect(leftoverModules('x\ty\tsink_name=gom_share', ['sink_name=gom_share'])).toEqual([]);
  });
});
