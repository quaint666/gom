import { execFile } from 'node:child_process';
import { appsPlaying, leftoverModules, linksToMake, type AppSound } from './sound.js';

/** Gom's capture sink, the microphone made from it, and the name the page finds that microphone by. One source for each value. */
export const SINK = 'gom_share';
export const SOURCE = 'gom_share_sound';
const SINK_LABEL = 'Gom-share';
/** No spaces: `pactl` takes the description as one word, and Chromium shows it as the device's label. */
export const SOURCE_LABEL = 'Gom-shared-sound';
/** How often the chosen app's streams are looked at again, so a new video or tab is heard within about this long. */
export const WATCH_MS = 1000;
/** How long the quick questions (are the tools there, which apps play) may take: a stuck sound system must not hold a share up for long. */
export const PROBE_MS = 3000;

/** Runs a program and gives what it printed; rejects when it fails or does not finish in time. */
export type Run = (file: string, args: string[], timeoutMs?: number) => Promise<string>;

export const run: Run = (file, args, timeoutMs = 10_000) => new Promise((resolve, reject) => {
  execFile(file, args, { maxBuffer: 32 * 1024 * 1024, timeout: timeoutMs }, (error, out) => (error === null ? resolve(out) : reject(error)));
});

export interface Rig {
  /** True when the tools are there (`pactl`, `pw-dump`, `pw-link`); when false, a share goes without sound and nothing else is asked. */
  available(): Promise<boolean>;
  /** The apps that have sound output open now, Gom itself left out. Empty when anything fails. */
  apps(): Promise<AppSound[]>;
  /** Makes the sink and its microphone and sends the named app's sound into them; keeps following that app's streams until `stop`. */
  start(app: string): Promise<void>;
  /** Takes the links and both modules away. Safe to call when nothing runs. */
  stop(): Promise<void>;
  /** Removes what an earlier run left loaded (it was killed, the computer lost power): called once when the app starts. */
  clean(): Promise<void>;
}

/**
 * The part that touches the sound system: PipeWire through the PulseAudio tools it ships, and `pw-link`. A null sink gets the one app's
 * output (a second link beside the one to the speakers, so the person still hears it); a remap of the sink's monitor then looks like an
 * ordinary microphone, which Chromium lists and a monitor it does not. Everything it makes it takes away again, and a leftover from a run
 * that did not end well is removed before a new one starts.
 */
export function createRig(deps: { run?: Run; own(): ReadonlySet<number> }): Rig {
  const exec = deps.run ?? run;
  let modules: number[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;
  let busy = false;

  const dump = async (timeoutMs?: number): Promise<unknown> => JSON.parse(await exec('pw-dump', [], timeoutMs)) as unknown;
  const names = [`sink_name=${SINK}`, `source_name=${SOURCE}`];
  const unload = async (ids: readonly number[]): Promise<void> => { for (const id of [...ids].reverse()) await exec('pactl', ['unload-module', String(id)]).catch(() => undefined); };
  const load = async (module: string, args: string[]): Promise<number> => {
    const id = Number((await exec('pactl', ['load-module', module, ...args])).trim());
    if (!Number.isInteger(id)) throw new Error('no module id');
    modules.push(id);
    return id;
  };

  async function follow(app: string): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const graph = await dump();
      const streams = appsPlaying(graph, deps.own()).find((a) => a.name === app)?.streams ?? [];
      for (const [out, into] of linksToMake(graph, streams, SINK)) await exec('pw-link', [String(out), String(into)]).catch(() => undefined);
    } catch { /* the next look tries again */ } finally { busy = false; }
  }

  const rig: Rig = {
    available: () => Promise.all([exec('pactl', ['info'], PROBE_MS), exec('pw-dump', ['--version'], PROBE_MS), exec('pw-link', ['--version'], PROBE_MS)]).then(() => true, () => false),
    apps: () => dump(PROBE_MS).then((graph) => appsPlaying(graph, deps.own()), () => []),
    async start(app) {
      await rig.stop();
      try {
        await rig.clean();
        await load('module-null-sink', [`sink_name=${SINK}`, `sink_properties=device.description=${SINK_LABEL}`]);
        await load('module-remap-source', [`master=${SINK}.monitor`, `source_name=${SOURCE}`, `source_properties=device.description=${SOURCE_LABEL}`]);
      } catch (error) { await rig.stop(); throw error; }
      await follow(app);
      timer = setInterval(() => { void follow(app); }, WATCH_MS);
    },
    async clean() {
      await unload(leftoverModules(await exec('pactl', ['list', 'short', 'modules']).catch(() => ''), names));
    },
    async stop() {
      if (timer !== null) { clearInterval(timer); timer = null; }
      const owned = modules;
      modules = [];
      await unload(owned);
    },
  };
  return rig;
}
