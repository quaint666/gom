/**
 * The opened pictures of encrypted chats, as the page shows them: fetched sealed, checked and opened on this device, and held in this
 * page's memory only, under an address of its own (`blob:`). One no message here holds any more is let go (E2E-80); leaving the page
 * lets go of them all.
 */
import type { HeldAttachment, Result } from '../api.js';
import { fromBase64, type Bytes } from '../keys/crypto.js';
import { openBlob } from './blob.js';
import { CEILING, type SealedPart } from './box.js';
import { pictureInfo } from './pictureinfo.js';

/** The formats a decrypted picture is shown as (E2E-5): anything else is not shown. */
const SHOWN = ['image/webp', 'image/jpeg', 'image/gif'];
/** How many are fetched at once. */
const AT_ONCE = 4;
/** A fetch that failed for the network or the server is tried again after this long, longer each time, up to the most. */
const RETRY_MS = 5_000, RETRY_MOST_MS = 60_000;

export interface SealedFiles {
  /** The address to show it by; null while it is on its way; false when it cannot be shown. */
  url(file: HeldAttachment, small: boolean): string | null | false;
  /** Only these uploads are still held by the page: the others are let go. */
  keep(ids: ReadonlySet<string>): void;
  /** Called when one that was asked for has come, or cannot. */
  listen(changed: () => void): void;
}

export interface FilesDeps {
  fetch(id: string, small: boolean): Promise<Result<Bytes>>;
  wait?(run: () => void, ms: number): void;
}

interface Entry { id: string; url?: string | false; tries: number }

/** A blob to show, or null: not a picture of the list, or over the pixel or frame limit (E2E-10). */
function shown(plain: Bytes): Blob | null {
  const info = pictureInfo(plain);
  if (info === null || !SHOWN.includes(info.type)) return null;
  const pixels = info.width * info.height;
  if (pixels > CEILING.pixels || info.frames > CEILING.frames || pixels * info.frames > CEILING.framePixels) return null;
  return new Blob([plain], { type: info.type });
}

export function createFiles(deps: FilesDeps) {
  const entries = new Map<string, Entry>();
  const queue: (() => Promise<void>)[] = [];
  let busy = 0;
  let changed: () => void = () => undefined;
  const wait = deps.wait ?? ((run, ms) => { setTimeout(run, ms); });
  const keyOf = (id: string, small: boolean) => (small ? `${id}/small` : id);

  function next(): void {
    while (busy < AT_ONCE && queue.length > 0) {
      busy++;
      void queue.shift()!().finally(() => { busy--; next(); });
    }
  }

  function load(key: string, entry: Entry, part: SealedPart, small: boolean): void {
    queue.push(async () => {
      // Let go while it waited: nothing is fetched.
      if (entries.get(key) !== entry) return;
      const got = await deps.fetch(entry.id, small);
      if (!got.ok && (got.error === 'network' || got.error === 'server')) {
        wait(() => { if (entries.get(key) === entry) load(key, entry, part, small); }, Math.min(RETRY_MOST_MS, RETRY_MS * 2 ** entry.tries++));
        return;
      }
      const plain = got.ok ? await openBlob(got.data, fromBase64(part.k), fromBase64(part.sha), part.n) : null;
      const blob = plain === null ? null : shown(plain);
      if (entries.get(key) !== entry) return;
      entry.url = blob === null ? false : URL.createObjectURL(blob);
      changed();
    });
    next();
  }

  return {
    url(file: HeldAttachment, small: boolean): string | null | false {
      const ref = file.sealed;
      if (!ref || file.kind !== 'image') return false;
      // One with no small version is its own.
      const little = small && ref.t !== undefined;
      const key = keyOf(file.id, little);
      let entry = entries.get(key);
      if (entry === undefined) {
        entries.set(key, entry = { id: file.id, tries: 0 });
        load(key, entry, little ? ref.t! : ref, little);
      }
      return entry.url ?? null;
    },
    /** One this device has just sealed: shown from what it has, not fetched again. */
    seed(id: string, small: boolean, plain: Bytes): void {
      const blob = shown(plain);
      entries.set(keyOf(id, small), { id, tries: 0, url: blob === null ? false : URL.createObjectURL(blob) });
    },
    keep(ids: ReadonlySet<string>): void {
      for (const [key, entry] of entries) {
        if (ids.has(entry.id)) continue;
        if (entry.url) URL.revokeObjectURL(entry.url);
        entries.delete(key);
      }
    },
    listen(run: () => void): void { changed = run; },
  } satisfies SealedFiles & { seed(id: string, small: boolean, plain: Bytes): void };
}
