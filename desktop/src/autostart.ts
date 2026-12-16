import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

/** The file's name, and what the app is started with when it should open to the tray and not show its window. */
export const AUTOSTART_FILE = 'gom-desktop.desktop';
export const HIDDEN_FLAG = '--hidden';
/** A line in the file that says Gom wrote it, so Gom never removes or rewrites one that someone made by hand. */
const MARKER = 'X-Gom-Autostart=true';

/** Where a desktop looks for programs to start at sign-in (the XDG autostart folder; GNOME, KDE, Xfce and the like all read it). */
export function autostartPath(env: Readonly<Record<string, string | undefined>>, home: string): string {
  const base = env['XDG_CONFIG_HOME'];
  return join(base !== undefined && isAbsolute(base) ? base : join(home, '.config'), 'autostart', AUTOSTART_FILE);
}

/** A program path as the `Exec` key wants it: in quotes, with the characters that mean something to the desktop escaped. */
export const quoteExec = (path: string): string => `"${path.replace(/[\\"`$]/g, '\\$&').replace(/%/g, '%%')}"`;

/** The autostart entry: starts `exec`, and with `hidden` opens to the tray instead of showing the window. */
export function autostartEntry(exec: string, hidden: boolean): string {
  return ['[Desktop Entry]', 'Type=Application', 'Name=Gom', `Exec=${quoteExec(exec)}${hidden ? ` ${HIDDEN_FLAG}` : ''}`,
    'Terminal=false', 'X-GNOME-Autostart-enabled=true', MARKER, ''].join('\n');
}

export interface AutostartDeps { file: string; exec: string; hidden: boolean }

/**
 * Makes the autostart entry match the choice: written when on, removed when off. A file Gom did not write (no marker) is left alone
 * and counts as a failure to turn it off. Never throws: a folder that cannot be written is `false`, for the caller to say so.
 */
export function setAutostart(on: boolean, deps: AutostartDeps): boolean {
  try {
    let existing: string | null = null;
    try { existing = readFileSync(deps.file, 'utf8'); } catch { /* none yet */ }
    if (existing !== null && !existing.includes(MARKER)) return on;
    if (on) {
      mkdirSync(dirname(deps.file), { recursive: true });
      writeFileSync(deps.file, autostartEntry(deps.exec, deps.hidden), { mode: 0o644 });
    } else rmSync(deps.file, { force: true });
    return true;
  } catch { return false; }
}
