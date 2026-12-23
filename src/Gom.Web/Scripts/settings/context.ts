import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { Api } from '../api.js';
import type { Desktop } from '../desktop.js';
import type { Installer } from '../install.js';
import type { Encryption } from '../keys-gate.js';
import type { Pusher } from '../push.js';
import type { SettingsStore } from './store.js';

/** What every part of Settings is given: the server, the way to move on, the shared store, and the one "an act is under way" guard. */
export interface SettingsContext {
  api: Api;
  go: (path: string) => void;
  store: SettingsStore;
  /** One act at a time over the whole page, as before: a form is off while another is being saved. */
  busy: boolean;
  start: () => boolean;
  stop: () => void;
  /** Signed out meanwhile: to sign in, then back to this same part. */
  signIn: () => void;
  pusher?: Pusher | undefined;
  desktop?: Desktop | undefined;
  installer?: Installer | undefined;
  browserCalls: boolean;
  /** Where encryption is switched on; none, and Settings shows nothing of it. */
  encryption?: Encryption | undefined;
}

export const SettingsCtx = createContext<SettingsContext | null>(null);
export function useSettings(): SettingsContext {
  const ctx = useContext(SettingsCtx);
  if (ctx === null) throw new Error('A part of Settings was drawn outside the page.');
  return ctx;
}
