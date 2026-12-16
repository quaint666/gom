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
  /** The person chose Mute or Hang up in the menu while a call is on. */
  callAction(action: 'mute' | 'hangup'): void;
}

/** Whether a call is on (and so Mute and Hang up are in the menu), and whether the microphone is off. */
export interface TrayCall { active: boolean; muted: boolean }

export interface AppTray { refresh(settings: Settings, unread: number): void; setCall(call: TrayCall): void }

/**
 * The tray icon: its menu is a way to open Gom, to turn notifications and "keep running" on or off, to change the server, and always
 * to quit. The count of unread messages is in its tooltip. While a call is on, Mute (a checkbox) and Hang up come first. (A tray icon needs a desktop that shows them: GNOME needs an extension.)
 */
export function createTray(deps: TrayDeps, settings: Settings): AppTray {
  const tray = new Tray(nativeImage.createFromPath(deps.icon));
  tray.on('click', () => deps.open());
  let last = { s: settings, unread: 0, call: { active: false, muted: false } as TrayCall };
  const build = (): void => {
    const { s, unread, call } = last;
    tray.setToolTip(unread > 0 ? `Gom (${unread})` : 'Gom');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: deps.strings.trayOpen, click: () => deps.open() },
      ...(call.active ? [
        { label: deps.strings.trayMute, type: 'checkbox' as const, checked: call.muted, click: () => deps.callAction('mute') },
        { label: deps.strings.trayHangUp, click: () => deps.callAction('hangup') },
      ] : []),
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
  build();
  return {
    refresh(s, unread) { last = { ...last, s, unread }; build(); },
    setCall(call) { if (call.active === last.call.active && call.muted === last.call.muted) return; last = { ...last, call }; build(); },
  };
}
