/**
 * Which apps are playing sound, and which PipeWire links carry one app's sound into Gom's own capture sink, read from `pw-dump`'s JSON.
 * Pure: nothing here runs a program (`soundrig.ts` does that), so it is tested on recorded dumps. Anything unexpected in the dump is
 * skipped, never thrown on: the sound is a convenience, and a share without it still works.
 */

/** One app that has opened sound output, and the PipeWire nodes (its streams) that carry it. */
export interface AppSound { name: string; streams: number[] }

/** A link to make: the id of an output port and of an input port. */
export type PortLink = readonly [output: number, input: number];

type Props = Record<string, unknown>;
interface Item { id: number; kind: string; props: Props; ends: Props }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The objects of a dump, each with its id, its kind (`Node`, `Port`, `Link`), its properties and the rest of its info. */
function items(dump: unknown): Item[] {
  if (!Array.isArray(dump)) return [];
  const found: Item[] = [];
  for (const entry of dump as unknown[]) {
    if (!isObject(entry) || typeof entry['id'] !== 'number' || typeof entry['type'] !== 'string' || !isObject(entry['info'])) continue;
    const info = entry['info'];
    found.push({ id: entry['id'], kind: entry['type'].split(':').pop() ?? '', props: isObject(info['props']) ? info['props'] : {}, ends: info });
  }
  return found;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * The apps that have sound output open, one entry for each (a browser with three tabs playing is one entry with three streams), by
 * name. `own` holds the process ids that are Gom itself: its sound is the call, and sharing it would send the friend their own voice.
 */
export function appsPlaying(dump: unknown, own: ReadonlySet<number>): AppSound[] {
  const byName = new Map<string, number[]>();
  for (const node of items(dump)) {
    if (node.kind !== 'Node' || node.props['media.class'] !== 'Stream/Output/Audio') continue;
    const pid = node.props['application.process.id'];
    if (typeof pid === 'number' && own.has(pid)) continue;
    const name = text(node.props['application.name']) || text(node.props['node.name']);
    if (name === '') continue;
    byName.set(name, [...(byName.get(name) ?? []), node.id]);
  }
  return [...byName].map(([name, streams]) => ({ name, streams })).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The links that bring the given streams into the sink named `sink`, left channel to left, right to right (a mono port goes to the
 * first input), without the links that already exist. Empty when the sink or a stream is not in the dump (yet): the caller asks again
 * when something new appears.
 */
export function linksToMake(dump: unknown, streams: readonly number[], sink: string): PortLink[] {
  const all = items(dump);
  const sinkNode = all.find((i) => i.kind === 'Node' && i.props['node.name'] === sink);
  if (sinkNode === undefined) return [];
  const portsOf = (node: number, direction: string): { id: number; channel: string }[] =>
    all.filter((i) => i.kind === 'Port' && i.props['node.id'] === node && i.props['port.direction'] === direction)
      .map((i) => ({ id: i.id, channel: text(i.props['audio.channel']) }));
  const inputs = portsOf(sinkNode.id, 'in');
  const made = new Set(all.filter((i) => i.kind === 'Link').map((i) => `${String(i.ends['output-port-id'])}>${String(i.ends['input-port-id'])}`));
  const wanted: PortLink[] = [];
  for (const stream of streams) {
    for (const out of portsOf(stream, 'out')) {
      const into = inputs.find((p) => p.channel === out.channel && out.channel !== '') ?? (inputs.length > 0 && out.channel === '' ? inputs[0] : undefined);
      if (into !== undefined && !made.has(`${String(out.id)}>${String(into.id)}`)) wanted.push([out.id, into.id]);
    }
  }
  return wanted;
}

/**
 * The ids of modules a run of Gom left loaded (a crash, a kill), from `pactl list short modules`: lines of id, name and arguments,
 * separated by tabs. Only a module that carries one of the given names is taken, never another program's.
 */
export function leftoverModules(listing: string, names: readonly string[]): number[] {
  const found: number[] = [];
  for (const line of listing.split('\n')) {
    const [id, , args = ''] = line.split('\t');
    const number = Number(id);
    if (Number.isInteger(number) && number >= 0 && names.some((name) => args.split(/\s+/).includes(name))) found.push(number);
  }
  return found;
}
