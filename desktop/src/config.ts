import { parseAddress } from './address.js';
import { LEVELS, type NoteLevel, type Settings } from './protocol.js';

export interface Config extends Settings {
  /** The server's origin, once it has been asked for and accepted; null until then (the first-run screen asks). */
  server: string | null;
  /** More origins whose pages may load in the window, such as a sign-in in front of the server (the Android app's `alsoAllow`). */
  alsoAllow: string[];
  /** The first time the window was closed, the person was asked what closing should do; it is not asked again. */
  closeAsked: boolean;
}

/** Every environment-specific value comes from configuration, so the server starts as null and the first run asks for it. */
export const DEFAULT_CONFIG: Config = { server: null, alsoAllow: [], notifications: true, level: 'words', closeToTray: true, startAtLogin: false, closeAsked: false };

const origin = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const a = parseAddress(v);
  return a.ok ? a.origin : null;
};
const origins = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v as unknown[] : []).map(origin).filter((o): o is string => o !== null))];

/**
 * The config as its file holds it. A file that is missing, damaged or hand-edited wrongly never stops the app: each part that is
 * not usable is the default, and the addresses are the same ones a typed address would be accepted as.
 */
export function parseConfig(text: string | null): Config {
  let raw: unknown = null;
  try { raw = text === null ? null : JSON.parse(text); } catch { /* a damaged file: the defaults */ }
  const o = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const flag = (name: string, fallback: boolean): boolean => (typeof o[name] === 'boolean' ? o[name] : fallback);
  return {
    server: origin(o['server']),
    alsoAllow: origins(o['alsoAllow']),
    notifications: flag('notifications', DEFAULT_CONFIG.notifications),
    level: LEVELS.includes(o['level'] as NoteLevel) ? o['level'] as NoteLevel : DEFAULT_CONFIG.level,
    closeToTray: flag('closeToTray', DEFAULT_CONFIG.closeToTray),
    startAtLogin: flag('startAtLogin', DEFAULT_CONFIG.startAtLogin),
    closeAsked: flag('closeAsked', DEFAULT_CONFIG.closeAsked),
  };
}

export const serializeConfig = (c: Config): string => `${JSON.stringify(c, null, 2)}\n`;

/** `GOM_SERVER` and `GOM_ALSO_ALLOW` (comma-separated) win over the file, for a run that must not touch it (testing, a script). */
export function withEnvironment(config: Config, env: Readonly<Record<string, string | undefined>>): Config {
  const server = origin(env['GOM_SERVER']);
  const extra = origins((env['GOM_ALSO_ALLOW'] ?? '').split(',').map((s) => s.trim()).filter((s) => s !== ''));
  return { ...config, server: server ?? config.server, alsoAllow: extra.length > 0 ? extra : config.alsoAllow };
}

/** What the window may show: the server, and what is also allowed. Empty until a server is known. */
export const allowedOrigins = (c: Config): string[] => (c.server === null ? [] : [c.server, ...c.alsoAllow.filter((o) => o !== c.server)]);
