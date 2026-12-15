import { SOURCE_LABEL, type Rig } from './soundrig.js';
import { soundMessage } from './protocol.js';
import type { Source } from './screen.js';

/** The first protocol that knows shared sound: a page that said hello with less is never offered it (it would not open the microphone). */
export const SOUND_FROM = 2;

export interface ShareSoundDeps {
  rig: Rig;
  /** Shows the apps and gives the name of the one clicked, or null for none (Cancel, Escape, the window closed). */
  choose(apps: Source[]): Promise<string | null>;
  /** Tells the page, in a message, the label of the microphone that carries the sound. */
  send(message: string): void;
}

export interface ShareSound {
  /** The page said hello, speaking protocol `version`. */
  pageSays(version: number): void;
  /** Asks which app's sound goes with a share just chosen, and sets it up. Does nothing, and never fails, when sound cannot be offered. */
  offer(): Promise<void>;
  /** Takes the sound away (the share ended, the page went, the app quits). */
  stop(): Promise<void>;
  /** Removes what an earlier run of the app left behind; once, when the app starts. */
  clean(): Promise<void>;
}

/**
 * Sound with a shared screen, from one app the person picks (`soundrig.ts` does the work on PipeWire). The app is asked only when the
 * page can use the answer, the tools are there and some app is playing; any failure leaves a share without sound, as before.
 */
export function createShareSound(deps: ShareSoundDeps): ShareSound {
  let page = 0;
  return {
    pageSays(version) { page = version; },
    async offer() {
      await deps.rig.stop();
      if (page < SOUND_FROM || !(await deps.rig.available())) return;
      const apps = await deps.rig.apps();
      if (apps.length === 0) return;
      const name = await deps.choose(apps.map((a) => ({ id: a.name, name: a.name, kind: 'window', thumbnail: '' })));
      if (name === null || !apps.some((a) => a.name === name)) return;
      await deps.rig.start(name);
      deps.send(soundMessage(SOURCE_LABEL));
    },
    stop: () => deps.rig.stop(),
    clean: () => deps.rig.clean(),
  };
}
