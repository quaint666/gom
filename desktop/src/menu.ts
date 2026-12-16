import { Menu, type MenuItemConstructorOptions } from 'electron';
import type { Settings } from './protocol.js';
import type { Strings } from './strings.js';

export interface MenuDeps {
  strings: Strings;
  settings: Settings;
  /** The developer tools are in the View menu only when `GOM_DEVTOOLS` is set. */
  devtools: boolean;
  setKeepRunning(on: boolean): void;
  setStartAtLogin(on: boolean): void;
  changeServer(): void;
  report(): void;
  quit(): void;
}

/** The window's menu: Gom's own choices, then what the keyboard needs (copying, reloading, zooming, full screen). */
export function buildAppMenu(deps: MenuDeps): Menu {
  const view: MenuItemConstructorOptions[] = [
    { role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' },
    ...(deps.devtools ? [{ type: 'separator' as const }, { role: 'toggleDevTools' as const }] : []),
  ];
  return Menu.buildFromTemplate([
    { label: 'Gom', submenu: [
      { label: deps.strings.trayChangeServer, click: () => deps.changeServer() },
      { label: deps.strings.trayKeepRunning, type: 'checkbox', checked: deps.settings.closeToTray, click: (item) => deps.setKeepRunning(item.checked) },
      { label: deps.strings.trayStartAtLogin, type: 'checkbox', checked: deps.settings.startAtLogin, click: (item) => deps.setStartAtLogin(item.checked) },
      { label: deps.strings.menuReport, click: () => deps.report() },
      { type: 'separator' },
      { label: deps.strings.trayQuit, accelerator: 'CmdOrCtrl+Q', click: () => deps.quit() },
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: view },
  ]);
}
