import { Menu, Tray, nativeImage } from 'electron';
import type { Settings } from './protocol.js';
import type { Strings } from './strings.js';

export interface TrayDeps {
  icon: string;
  strings: Strings;
  open(): void;
  setNotifications(on: boolean): void;
  setKeepRunning(on: boolean): void;
  setStartAtLogin(on: boolean): void;
  changeServer(): void;
  report(): void;
  quit(): void;
}

export interface AppTray { refresh(settings: Settings, unread: number): void }

/**
 * The tray icon: its menu is a way to open Gom, to turn notifications and "keep running" on or off, to change the server, and always
 * to quit. The count of unread messages is in its tooltip. (A tray icon needs a desktop that shows them: GNOME needs an extension.)
 */
export function createTray(deps: TrayDeps, settings: Settings): AppTray {
  const tray = new Tray(nativeImage.createFromPath(deps.icon));
  tray.on('click', () => deps.open());
  const refresh = (s: Settings, unread: number): void => {
    tray.setToolTip(unread > 0 ? `Gom (${unread})` : 'Gom');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: deps.strings.trayOpen, click: () => deps.open() },
      { type: 'separator' },
      { label: deps.strings.trayNotifications, type: 'checkbox', checked: s.notifications, click: (item) => deps.setNotifications(item.checked) },
      { label: deps.strings.trayKeepRunning, type: 'checkbox', checked: s.closeToTray, click: (item) => deps.setKeepRunning(item.checked) },
      { label: deps.strings.trayStartAtLogin, type: 'checkbox', checked: s.startAtLogin, click: (item) => deps.setStartAtLogin(item.checked) },
      { label: deps.strings.trayChangeServer, click: () => deps.changeServer() },
      { label: deps.strings.menuReport, click: () => deps.report() },
      { type: 'separator' },
      { label: deps.strings.trayQuit, click: () => deps.quit() },
    ]));
  };
  refresh(settings, 0);
  return { refresh };
}
