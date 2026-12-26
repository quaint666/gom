// What a phone writes in a video about where it was taken is left behind when the page converts it. Node has no video encoder, so the
// pictures are copied here rather than encoded again; everything else is the page's own conversion.
import { BufferTarget, Conversion, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output } from 'mediabunny';
import { expect, it, vi } from 'vitest';
import { prepareVideo } from '../Scripts/video.js';

const PLACE = '+10.7769+106.7009/';

async function recorded(): Promise<File> {
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const pictures = new EncodedVideoPacketSource('avc');
  output.addVideoTrack(pictures, { name: PLACE });
  output.setMetadataTags({ raw: { '©xyz': PLACE } });
  await output.start();
  const description = new Uint8Array([1, 0x42, 0xc0, 0x1e, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0xc0, 0x1e, 1, 0, 4, 0x68, 0xce, 0x3c, 0x80]);
  await pictures.add(new EncodedPacket(new Uint8Array([0, 0, 0, 2, 0x65, 0x88]), 'key', 0, 1), { decoderConfig: { codec: 'avc1.42c01e', codedWidth: 640, codedHeight: 360, description } });
  await output.finalize();
  return new File([output.target.buffer!], 'clip.mp4', { type: 'video/mp4' });
}

const says = async (file: Blob): Promise<boolean> => new TextDecoder('latin1').decode(await file.arrayBuffer()).includes(PLACE);

it('SEC-26: a video made ready on the device does not say where it was taken', async () => {
  const original = await recorded();
  expect(await says(original)).toBe(true);
  const init = Conversion.init.bind(Conversion);
  vi.spyOn(Conversion, 'init').mockImplementation((options) => init({ ...options, video: {} }));

  const made = await prepareVideo(original, () => {}, 45 * 1024 * 1024);

  if (made === null || made === 'too_long') throw new Error(`not made: ${made}`);
  expect(await says(made.video)).toBe(false);
});
