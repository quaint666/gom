import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTray, type TrayDeps } from '../src/tray.js';
import { STRINGS } from '../src/strings.js';

interface Item { label?: string; checked?: boolean; click?(item: { checked: boolean }): void }
const menus: Item[][] = [];
let [pressed, tip]: [() => void, string] = [() => undefined, ''];
vi.mock('electron', () => ({
  Menu: { buildFromTemplate: (items: Item[]) => items },
  Tray: class { on(_: string, f: () => void): void { pressed = f; } setToolTip(text: string): void { tip = text; } setContextMenu(items: Item[]): void { menus.push(items); } },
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

describe('the tray icon', () => {
  function tray() {
    const deps = { icon: 'icon.png', strings: STRINGS.en, callAction: vi.fn(), open: vi.fn(), setNotifications: vi.fn(), setKeepRunning: vi.fn(), setStartAtLogin: vi.fn(), changeServer: vi.fn(), report: vi.fn(), quit: vi.fn() };
    return { deps, tray: createTray(deps, settings) };
  }

  it('PLT-19: a press opens Gom, and its menu does what each line says', () => {
    const { deps } = tray();
    pressed();
    expect(deps.open).toHaveBeenCalledOnce();
    const words = STRINGS.en;
    for (const [label, done] of [[words.trayOpen, deps.open], [words.trayChangeServer, deps.changeServer], [words.menuReport, deps.report], [words.trayQuit, deps.quit]] as const) {
      done.mockClear();
      item(label).click!({ checked: false });
      expect(done, label).toHaveBeenCalledOnce();
    }
    for (const [label, done, on] of [[words.trayNotifications, deps.setNotifications, true], [words.trayKeepRunning, deps.setKeepRunning, true], [words.trayStartAtLogin, deps.setStartAtLogin, false]] as const) {
      expect(item(label).checked, label).toBe(on);
      item(label).click!({ checked: !on });
      expect(done, label).toHaveBeenCalledWith(!on);
    }
  });

  it('NOT-9: says how many are unread, and nothing when none is', () => {
    const { tray: icon } = tray();
    expect(tip).toBe('Gom');
    icon.refresh(settings, 1);
    expect(tip).toBe('Gom (1)');
    icon.refresh({ ...settings, notifications: false }, 0);
    expect(tip).toBe('Gom');
    expect(item(STRINGS.en.trayNotifications).checked).toBe(false);
  });
});
