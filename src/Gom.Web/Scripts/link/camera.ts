/** Reading a linking code with the camera. The camera runs only while this does, and nothing it sees leaves the page. */
import { decodeQR } from 'qr/decode.js';
import { parseLinkCode } from './code.js';

/** How often a frame is read, and the longest side it is read at: enough for a code on a screen held near. */
export const FRAME_MS = 250;
const MAX_SIDE = 800;

/** What a QR code in this picture says, or null when there is none that can be read. */
export function readFrame(image: { width: number; height: number; data: Uint8ClampedArray | Uint8Array }): string | null {
  try { return decodeQR(image); } catch { return null; }
}

/**
 * Shows the camera in `video` and calls `found` once, with the first Gom linking code it sees; other codes are passed over. It
 * stops itself once the picture is no longer on screen. Throws when there is no camera or it is refused.
 */
export async function openScanner(video: HTMLVideoElement, found: (code: string) => void, hidden: () => void): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  const canvas = document.createElement('canvas');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  const stop = () => {
    over = true;
    clearTimeout(timer);
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  };

  function read(): void {
    if (over) return;
    // Another tab of Gom, or another page over it: the camera must not stay on unseen.
    if (!video.isConnected || video.checkVisibility?.() === false) { stop(); hidden(); return; }
    const { videoWidth: width, videoHeight: height } = video;
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const context = width > 0 && height > 0 ? canvas.getContext('2d', { willReadFrequently: true }) : null;
    if (context !== null) {
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const code = readFrame(context.getImageData(0, 0, canvas.width, canvas.height));
      if (code !== null && parseLinkCode(code) !== null) { stop(); found(code); return; }
    }
    timer = setTimeout(read, FRAME_MS);
  }

  video.srcObject = stream;
  void video.play()?.catch(() => undefined);
  timer = setTimeout(read, FRAME_MS);
  return stop;
}
