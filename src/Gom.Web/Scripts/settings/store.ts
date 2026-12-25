import { signal, type Signal } from '@preact/signals';
import type { Api, Blocked, Failure, PushState, SessionInfo, User } from '../api.js';
import type { OwnerCounts } from '../pages/owner.js';
import { chosenScheme, storedBlack, storedLift, storedPalette, storedPattern, type Choice, type Palette, type Pattern } from '../theme.js';
import { sectionOf, type Section } from './sections.js';

/**
 * What the parts of Settings share: the person, the last refusal, which part is open, and what the menu says under each row (so the menu
 * and the part read the same value). Everything a part keeps for itself (what is typed, a status line) is in the part.
 */
export interface SettingsStore {
  section: Signal<Section | null>;
  user: Signal<User | null>;
  /** The last refusal: said at the top of the open part, or in the menu while none is open. */
  error: Signal<Failure | null>;
  sessions: Signal<SessionInfo[]>;
  blocked: Signal<Blocked[]>;
  receipts: Signal<boolean>;
  /** Notifications on this server (null: off, or not known yet). */
  push: Signal<PushState | null>;
  /** The owner's counts under their menu rows (null: not known yet). */
  counts: Signal<OwnerCounts | null>;
  /** How many sticker packs this person made (null: not known yet). */
  myPacks: Signal<number | null>;
  scheme: Signal<Choice>;
  palette: Signal<Palette>;
  pattern: Signal<Pattern>;
  black: Signal<boolean>;
  /** How deep dark pages are on this device (percent of the pair's own dark; the slider). */
  lift: Signal<number>;
}

export function createStore(path: string): SettingsStore {
  return {
    section: signal(sectionOf(path)),
    user: signal(null), error: signal(null), sessions: signal([]), blocked: signal([]), receipts: signal(true), push: signal(null),
    counts: signal(null), myPacks: signal(null),
    scheme: signal(chosenScheme()), palette: signal(storedPalette()), pattern: signal(storedPattern()), black: signal(storedBlack()), lift: signal(storedLift()),
  };
}

/** The devices signed in and the people blocked, asked again (after a password change, a device ended, a person unblocked). */
export async function loadLists(api: Api, store: SettingsStore): Promise<void> {
  const [result, blocks] = await Promise.all([api.sessions(), api.blocks()]);
  if (result.ok) store.sessions.value = result.data; else store.error.value = result;
  if (blocks.ok) store.blocked.value = blocks.data;
}
