import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseConfig, serializeConfig, type Config } from './config.js';

/** The config file; a missing or damaged one is the defaults (see `parseConfig`). */
export function readConfig(file: string): Config {
  let text: string | null = null;
  try { text = readFileSync(file, 'utf8'); } catch { /* none yet: the defaults */ }
  return parseConfig(text);
}

/** Like `writeConfig`, but a disk that is full or read-only is `false` for the caller to carry on without, not an error thrown into the app. */
export function tryWriteConfig(file: string, config: Config): boolean {
  try { writeConfig(file, config); return true; } catch { return false; }
}

/** Written beside itself and then renamed, so a power cut never leaves half a file; readable by this person only. */
export function writeConfig(file: string, config: Config): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, serializeConfig(config), { mode: 0o600 });
  renameSync(temporary, file);
}
