import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

/** A log file is moved aside (one old copy is kept) once it is this big, so it never grows without end. */
export const MAX_LOG_BYTES = 1_000_000;
const MAX_LINE = 500;

export interface Log { write(text: string): void }

/** Moves a file that has grown past the limit to `<file>.1`, replacing the one there. Anything that goes wrong is ignored. */
export function rotateLog(file: string): void {
  try { if (statSync(file).size > MAX_LOG_BYTES) renameSync(file, `${file}.1`); } catch { /* none yet, or not ours to move */ }
}

/**
 * The app's own log: one line for each event, with the time, in a folder the person can open ("Report a problem"). It never holds
 * message words, names or addresses: only what happened (the version, an error code, a process that ended). Writing never throws.
 */
export function createLog(file: string, now: () => Date = () => new Date()): Log {
  rotateLog(file);
  let size = 0;
  try { size = statSync(file).size; } catch { /* none yet */ }
  return {
    write(text) {
      const line = `${now().toISOString()} ${text.replace(/\s+/g, ' ').slice(0, MAX_LINE)}\n`;
      try {
        mkdirSync(dirname(file), { recursive: true });
        if (size > MAX_LOG_BYTES) { rotateLog(file); size = 0; }
        appendFileSync(file, line, { mode: 0o600 });
        size += line.length;
      } catch { /* a full disk must not stop the app */ }
    },
  };
}
