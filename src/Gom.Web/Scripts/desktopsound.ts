/**
 * The sound of a shared screen in the desktop app. A browser gives a share its sound itself; Electron on Linux gives none, so the app
 * makes a microphone that carries one chosen app's sound (`desktop/src/soundrig.ts`) and says its label, and the page opens it here
 * and adds its track to the share. Echo cancelling and the like are off: it is music or a film, not a voice.
 */
const AS_IS = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

export type Devices = Pick<MediaDevices, 'enumerateDevices' | 'getUserMedia'>;

/** The track of the microphone with this label, or null when there is none or it cannot be opened (the share then has no sound). */
export async function sharedSoundTrack(label: string, devices: Devices): Promise<MediaStreamTrack | null> {
  try {
    const found = (await devices.enumerateDevices()).find((d) => d.kind === 'audioinput' && d.label === label);
    if (found === undefined) return null;
    const stream = await devices.getUserMedia({ audio: { ...AS_IS, deviceId: { exact: found.deviceId }, channelCount: 2 } });
    return stream.getAudioTracks()[0] ?? null;
  } catch { return null; }
}

/**
 * Adds the track to the share, and calls `ended` once, when the track is stopped by the page (`stop()` raises no event) or ends by
 * itself: that is when the app takes the sound it made away.
 */
export function addToShare(share: MediaStream, track: MediaStreamTrack, ended: () => void): void {
  let told = false;
  const tell = (): void => { if (!told) { told = true; ended(); } };
  const stop = track.stop.bind(track);
  track.stop = () => { stop(); tell(); };
  track.addEventListener('ended', tell);
  share.addTrack(track);
}
