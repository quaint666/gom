import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTray, type TrayDeps } from '../src/tray.js';
import { STRINGS } from '../src/strings.js';

interface Item { label?: string; checked?: boolean; click?(item: { checked: boolean }): void }
const menus: Item[][] = [];
vi.mock('electron', () => ({
  Menu: { buildFromTemplate: (items: Item[]) => items },
  Tray: class { on(): void { /* the click */ } setToolTip(): void { /* not looked at */ } setContextMenu(items: Item[]): void { menus.push(items); } },
  nativeImage: { createFromPath: () => ({}) },
}));
beforeEach(() => { menus.length = 0; });

const settings = { notifications: true, level: 'words' as const, closeToTray: true, startAtLogin: false };
const labels = (): (string | undefined)[] => menus.at(-1)!.map((i) => i.label);
const item = (label: string): Item => menus.at(-1)!.find((i) => i.label === label)!;

describe('the tray menu in a call', () => {
  it('PLT-22: offers Mute and Hang up while a call is on, and neither before or after', () => {
    const asked: string[] = [];
    const deps: TrayDeps = {
      icon: 'icon.png', strings: STRINGS.en, callAction: (action) => asked.push(action),
      open: vi.fn(), setNotifications: vi.fn(), setKeepRunning: vi.fn(), setStartAtLogin: vi.fn(), changeServer: vi.fn(), report: vi.fn(), quit: vi.fn(),
    };
    const tray = createTray(deps, settings);
    const inCall = [STRINGS.en.trayMute, STRINGS.en.trayHangUp];
    expect(labels()).not.toContain(inCall[0]);
    expect(labels()).not.toContain(inCall[1]);
    tray.setCall({ active: true, muted: false });
    expect(labels()).toEqual(expect.arrayContaining(inCall));
    expect(item(STRINGS.en.trayMute).checked).toBe(false);
    item(STRINGS.en.trayMute).click!({ checked: true });
    item(STRINGS.en.trayHangUp).click!({ checked: false });
    expect(asked).toEqual(['mute', 'hangup']);
    tray.setCall({ active: true, muted: true });
    expect(item(STRINGS.en.trayMute).checked).toBe(true);
    tray.setCall({ active: false, muted: false });
    expect(labels()).not.toContain(inCall[0]);
    expect(labels()).not.toContain(inCall[1]);
  });
});
