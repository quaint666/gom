/**
 * The opened pictures, videos and files of encrypted chats, as the page shows them: fetched sealed, checked and opened on this device,
 * and held in this page's memory only, under an address of its own (`blob:`). One no message here holds any more is let go (E2E-80);
 * leaving the page lets go of them all. Pictures and still pictures are fetched when drawn; a video or file when the person asks for it.
 */
import type { HeldAttachment, Result } from '../api.js';
import { fromBase64, type Bytes } from '../keys/crypto.js';
import { openBlob } from './blob.js';
import { CEILING, type SealedPart } from './box.js';
import { pictureInfo } from './pictureinfo.js';
import { shownType } from './sniff.js';

/** The formats a decrypted picture is shown as (E2E-5): anything else is not shown. */
const SHOWN = ['image/webp', 'image/jpeg', 'image/gif'];
/** How many are fetched at once. */
const AT_ONCE = 4;
/** A fetch that failed for the network or the server is tried again after this long, longer each time, up to the most. */
const RETRY_MS = 5_000, RETRY_MOST_MS = 60_000;

/** A video or file that has been opened: the address it is shown or saved by, and what its first bytes say it is. */
export interface Opened { url: string; type: string }

export interface SealedFiles {
  /** The address to show a picture, or a video's still picture, by; null while it is on its way; false when it cannot be shown. */
  url(file: HeldAttachment, small: boolean): string | null | false;
  /** A video or file as far as it has come: undefined before it was asked for. */
  opened(file: HeldAttachment): Opened | null | false | undefined;
  /** Fetches and opens a video or file, once. */
  open(file: HeldAttachment): Promise<Opened | false>;
  /** Only these uploads are still held by the page: the others are let go. */
  keep(ids: ReadonlySet<string>): void;
  /** Called when one that was asked for has come, or cannot. */
  listen(changed: () => void): void;
}

export interface FilesDeps {
  fetch(id: string, small: boolean): Promise<Result<Bytes>>;
  wait?(run: () => void, ms: number): void;
}

interface Entry { id: string; url?: string | false; type?: string; tries: number; waiting?: (() => void)[] }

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

  /** Keeps what was opened, under a type of the list alone (E2E-5); null: it did not open. */
  function hold(entry: Entry, plain: Bytes | null, kind: 'image' | 'video' | 'file'): void {
    const blob = plain === null ? null : kind === 'image' ? shown(plain) : new Blob([plain], { type: shownType(kind, plain) });
    entry.url = blob === null ? false : URL.createObjectURL(blob);
    if (blob !== null) entry.type = blob.type;
  }
  const settle = (entry: Entry): void => { for (const done of entry.waiting?.splice(0) ?? []) done(); };

  /** `first`: the person is waiting for it, so it goes ahead of what is only drawn. */
  function load(key: string, entry: Entry, part: SealedPart, small: boolean, kind: 'image' | 'video' | 'file', first = false): void {
    queue[first ? 'unshift' : 'push'](async () => {
      // Let go while it waited: nothing is fetched.
      if (entries.get(key) !== entry) return;
      const got = await deps.fetch(entry.id, small);
      if (!got.ok && (got.error === 'network' || got.error === 'server')) {
        wait(() => { if (entries.get(key) === entry) load(key, entry, part, small, kind, first); }, Math.min(RETRY_MOST_MS, RETRY_MS * 2 ** entry.tries++));
        return;
      }
      const plain = got.ok ? await openBlob(got.data, fromBase64(part.k), fromBase64(part.sha), part.n) : null;
      if (entries.get(key) !== entry) return;
      hold(entry, plain, kind);
      settle(entry);
      changed();
    });
    next();
  }

  const now = (entry: Entry): Opened | false | null => (entry.url === undefined ? null : entry.url === false ? false : { url: entry.url, type: entry.type! });

  return {
    url(file: HeldAttachment, small: boolean): string | null | false {
      const ref = file.sealed;
      // A video is drawn by its still picture alone; its own bytes wait to be asked for, and a file has nothing to draw.
      if (!ref || file.kind === 'file' || (file.kind === 'video' && (!small || ref.t === undefined))) return false;
      // One with no small version is its own.
      const little = small && ref.t !== undefined;
      const key = keyOf(file.id, little);
      let entry = entries.get(key);
      if (entry === undefined) {
        entries.set(key, entry = { id: file.id, tries: 0 });
        // A still picture is a picture, whatever it is the picture of.
        load(key, entry, little ? ref.t! : ref, little, 'image');
      }
      return entry.url ?? null;
    },
    opened(file: HeldAttachment): Opened | null | false | undefined {
      if (!file.sealed) return false;
      const entry = entries.get(keyOf(file.id, false));
      return entry === undefined ? undefined : now(entry);
    },
    open(file: HeldAttachment): Promise<Opened | false> {
      const ref = file.sealed;
      if (!ref) return Promise.resolve(false);
      const key = keyOf(file.id, false);
      let entry = entries.get(key);
      const asked = entry === undefined;
      if (entry === undefined) entries.set(key, entry = { id: file.id, tries: 0 });
      const held = entry;
      const done = new Promise<Opened | false>((resolve) => {
        const answer = () => resolve(now(held) || false);
        if (held.url === undefined) (held.waiting ??= []).push(answer); else answer();
      });
      if (asked) { load(key, held, ref, false, file.kind, true); changed(); }
      return done;
    },
    /** One this device has just sealed: shown from what it has, not fetched again. */
    seed(id: string, small: boolean, plain: Bytes, kind: 'image' | 'video' | 'file' = 'image'): void {
      const entry: Entry = { id, tries: 0 };
      hold(entry, plain, kind);
      entries.set(keyOf(id, small), entry);
    },
    keep(ids: ReadonlySet<string>): void {
      for (const [key, entry] of entries) {
        if (ids.has(entry.id)) continue;
        if (entry.url) URL.revokeObjectURL(entry.url);
        entries.delete(key);
        // Whoever waited for it is told there is nothing.
        delete entry.url;
        settle(entry);
      }
    },
    listen(run: () => void): void { changed = run; },
  } satisfies SealedFiles & { seed(id: string, small: boolean, plain: Bytes, kind?: 'image' | 'video' | 'file'): void };
}
