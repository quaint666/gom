/**
 * A camera's picture can be wide or tall, whatever shape the call is drawn in (a computer's camera on a phone, a phone's on a computer).
 * Their picture is cropped to fill only when the two shapes agree, else shown whole; a computer's call card and your own small picture
 * take the camera's shape. The sizes are known only once a picture arrives, so this runs after each draw and when a video changes size.
 */
export function shapePictures(host: ParentNode): void {
  const wide = (v: HTMLVideoElement | null) => v !== null && v.videoWidth > v.videoHeight;
  const theirs = host.querySelector<HTMLVideoElement>('.call-picture');
  host.querySelector('.call-box')?.toggleAttribute('data-wide', wide(theirs));
  // Measured after the card has taken its shape.
  for (const v of host.querySelectorAll<HTMLVideoElement>('.call-picture, .side-face > video'))
    if (v.videoWidth > 0) v.toggleAttribute('data-whole', wide(v) !== v.clientWidth > v.clientHeight);
  for (const tile of host.querySelectorAll('.call-self')) tile.toggleAttribute('data-wide', wide(tile.querySelector('video')));
}
