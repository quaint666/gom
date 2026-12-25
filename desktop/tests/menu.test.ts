import { describe, expect, it, vi } from 'vitest';
import { buildAppMenu, type MenuDeps } from '../src/menu.js';
import { STRINGS } from '../src/strings.js';

interface Item { label?: string; role?: string; type?: string; submenu?: Item[] }
vi.mock('electron', () => ({ Menu: { buildFromTemplate: (items: Item[]) => items } }));

const deps = (language: 'vi' | 'en'): MenuDeps => ({
  strings: STRINGS[language], settings: { notifications: true, level: 'words', closeToTray: true, startAtLogin: false }, devtools: false,
  setKeepRunning: () => undefined, setStartAtLogin: () => undefined, changeServer: () => undefined, report: () => undefined, quit: () => undefined,
});
/** Every item shown, at any depth. */
const shown = (items: Item[]): Item[] => items.flatMap((i) => [i, ...shown(i.submenu ?? [])]).filter((i) => i.type !== 'separator');

describe('the window\'s menu', () => {
  it('PLT-27: says every item in the computer\'s language: none is left for Electron to word in English', () => {
    const items = shown(buildAppMenu(deps('vi')) as unknown as Item[]);
    expect(items.filter((i) => i.label === undefined)).toEqual([]);
    expect(items.map((i) => i.label)).toEqual(expect.arrayContaining(['Sửa', 'Xem', 'Sao chép', 'Dán', 'Tải lại', 'Toàn màn hình']));
    expect(items.map((i) => i.label)).not.toContain('View');
  });
});
