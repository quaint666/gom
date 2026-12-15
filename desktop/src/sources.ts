import { desktopCapturer } from 'electron';
import type { Source } from './screen.js';

/** The size of the pictures in the picker; none are made on Wayland, where the system dialog shows its own. */
const THUMBNAIL = { width: 320, height: 200 };

const describe = (wayland: boolean) => (s: Electron.DesktopCapturerSource): Source => ({
  id: s.id, name: s.name, kind: s.id.startsWith('screen:') ? 'screen' : 'window',
  thumbnail: wayland || s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
});

/**
 * What can be shared, from Electron. On X11 this lists the screens and then the windows, each with a picture. They are asked for one
 * after the other, not together: asked together the screen is sometimes missing from the answer [verified, under xvfb], and a window
 * list that fails must not take the screens with it. On Wayland there is no list: the call shows the system's dialog and returns the
 * one source chosen there, and it fails when that dialog is cancelled.
 */
export async function listSources(wayland: boolean): Promise<Source[]> {
  const ask = (types: ('screen' | 'window')[]): Promise<Source[]> =>
    desktopCapturer.getSources({ types, thumbnailSize: wayland ? { width: 0, height: 0 } : THUMBNAIL, fetchWindowIcons: false }).then((found) => found.map(describe(wayland)));
  if (wayland) return ask(['screen', 'window']);
  const screens = await ask(['screen']);
  const windows = await ask(['window']).catch((): Source[] => []);
  return [...screens, ...windows];
}
