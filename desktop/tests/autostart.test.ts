import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUTOSTART_FILE, HIDDEN_FLAG, autostartEntry, autostartPath, quoteExec, setAutostart } from '../src/autostart.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'gom-auto-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('autostartPath', () => {
  // no requirement: the desktop's own autostart format
  it('is in XDG_CONFIG_HOME when that is an absolute path, and in ~/.config otherwise', () => {
    expect(autostartPath({ XDG_CONFIG_HOME: '/cfg' }, '/home/a')).toBe(`/cfg/autostart/${AUTOSTART_FILE}`);
    expect(autostartPath({}, '/home/a')).toBe(`/home/a/.config/autostart/${AUTOSTART_FILE}`);
    expect(autostartPath({ XDG_CONFIG_HOME: '' }, '/home/a')).toBe(`/home/a/.config/autostart/${AUTOSTART_FILE}`);
    expect(autostartPath({ XDG_CONFIG_HOME: 'relative/dir' }, '/home/a')).toBe(`/home/a/.config/autostart/${AUTOSTART_FILE}`);
  });
});

describe('autostartEntry', () => {
  it('PLT-19: starts the program, opening to the tray only when asked, and says Gom wrote it', () => {
    const shown = autostartEntry('/opt/Gom/gom-desktop', false);
    expect(shown).toContain('Exec="/opt/Gom/gom-desktop"\n');
    expect(shown).toContain('Type=Application');
    expect(shown).toContain('X-Gom-Autostart=true');
    expect(autostartEntry('/opt/Gom/gom-desktop', true)).toContain(`Exec="/opt/Gom/gom-desktop" ${HIDDEN_FLAG}\n`);
  });
  // no requirement: the desktop's own autostart format
  it('quotes a path the way the desktop reads it', () => {
    expect(quoteExec('/opt/My Apps/gom')).toBe('"/opt/My Apps/gom"');
    expect(quoteExec('/a"b$c`d\\e%f')).toBe('"/a\\"b\\$c\\`d\\\\e%%f"');
  });
});

describe('setAutostart', () => {
  const entry = (hidden = true) => ({ file: join(dir, 'config', 'autostart', AUTOSTART_FILE), exec: '/opt/Gom/gom-desktop', hidden });
  it('PLT-19: writes the entry when on, in a folder it makes, and removes it when off', () => {
    const d = entry();
    expect(setAutostart(true, d)).toBe(true);
    expect(readFileSync(d.file, 'utf8')).toBe(autostartEntry(d.exec, true));
    expect(statSync(d.file).mode & 0o777).toBe(0o644);
    expect(setAutostart(false, d)).toBe(true);
    expect(existsSync(d.file)).toBe(false);
  });
  it('PLT-19: rewrites its own file when the choice behind it changes', () => {
    const d = entry(true);
    setAutostart(true, d);
    setAutostart(true, { ...d, hidden: false });
    expect(readFileSync(d.file, 'utf8')).not.toContain(HIDDEN_FLAG);
  });
  // no requirement: a folder with nothing or no room to write
  it('turning it off when there is none is fine', () => {
    expect(setAutostart(false, entry())).toBe(true);
  });
  it('PLT-19: leaves a file it did not write alone, and says it could not turn that off', () => {
    const d = entry();
    mkdirSync(join(dir, 'config', 'autostart'), { recursive: true });
    writeFileSync(d.file, '[Desktop Entry]\nExec=something-else\n');
    expect(setAutostart(false, d)).toBe(false);
    expect(setAutostart(true, d)).toBe(true);   // already starting something at sign-in: not replaced
    expect(readFileSync(d.file, 'utf8')).toContain('something-else');
  });
  // no requirement: a folder with nothing or no room to write
  it('says false, and throws nothing, when the folder cannot be written', () => {
    writeFileSync(join(dir, 'config'), 'a file where the folder should be');
    expect(setAutostart(true, entry())).toBe(false);
  });
});
