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
  // A role does what the keyboard expects; its own label would be English whatever the computer speaks (PLT-27).
  const s = deps.strings;
  const edit: MenuItemConstructorOptions[] = [
    { role: 'undo', label: s.menuUndo }, { role: 'redo', label: s.menuRedo }, { type: 'separator' },
    { role: 'cut', label: s.menuCut }, { role: 'copy', label: s.menuCopy }, { role: 'paste', label: s.menuPaste }, { role: 'delete', label: s.menuDelete },
    { type: 'separator' }, { role: 'selectAll', label: s.menuSelectAll },
  ];
  const view: MenuItemConstructorOptions[] = [
    { role: 'reload', label: s.menuReload }, { role: 'resetZoom', label: s.menuActualSize }, { role: 'zoomIn', label: s.menuZoomIn },
    { role: 'zoomOut', label: s.menuZoomOut }, { type: 'separator' }, { role: 'togglefullscreen', label: s.menuFullScreen },
    ...(deps.devtools ? [{ type: 'separator' as const }, { role: 'toggleDevTools' as const, label: 'DevTools' }] : []),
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
    { label: s.menuEdit, submenu: edit },
    { label: s.menuView, submenu: view },
  ]);
}
