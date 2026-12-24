import { describe, expect, it, vi } from 'vitest';
import { recordVoice, VOICE_RATE, VOICE_SECONDS, voiceStamp, wav } from '../Scripts/voice.js';

describe('voice messages', () => {
  it('MSG-48: lasts at most five minutes, at 16,000 samples a second', () => {
    expect(VOICE_SECONDS).toBe(300);
    expect(VOICE_RATE).toBe(16_000);
  });

  // no requirement: how the page reads and writes what goes to the server or an app
  it('writes one channel as a 16-bit PCM WAV that the server takes as sound', async () => {
    const file = wav(new Float32Array([0, 1, -1, 2, -2, 0.5]), 16_000);
    expect(file.type).toBe('audio/wav');
    const v = new DataView(await file.arrayBuffer());
    const ascii = (at: number, n: number) => String.fromCharCode(...new Uint8Array(v.buffer, at, n));
    expect(v.byteLength).toBe(44 + 12);
    expect(ascii(0, 4)).toBe('RIFF');
    expect(v.getUint32(4, true)).toBe(36 + 12);
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(v.getUint16(20, true)).toBe(1);        // PCM
    expect(v.getUint16(22, true)).toBe(1);        // one channel
    expect(v.getUint32(24, true)).toBe(16_000);
    expect(v.getUint32(28, true)).toBe(32_000);   // bytes a second
    expect(v.getUint16(32, true)).toBe(2);
    expect(v.getUint16(34, true)).toBe(16);
    expect(ascii(36, 4)).toBe('data');
    expect(v.getUint32(40, true)).toBe(12);
    // Out of range is held at the ends, not wrapped round.
    expect([0, 1, 2, 3, 4, 5].map((i) => v.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32768, 32767, -32768, 16384]);
  });

  it('MSG-48: names a recording by when it was made, in this device’s time, with no colon', () => {
    expect(voiceStamp(new Date(2026, 10, 8, 9, 5, 3))).toBe('2026-11-08 09.05.03');
  });

  it('MSG-48: still gives what was recorded when the microphone went away before "send"', async () => {
    class Recorder {
      static last: Recorder;
      state = 'recording'; mimeType = 'audio/webm';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor() { Recorder.last = this; }
      start(): void {}
      /** As a browser does: on an inactive recorder it does nothing at all. */
      stop(): void { if (this.state === 'inactive') return; this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['abc']) }); this.onstop?.(); }
    }
    vi.stubGlobal('MediaRecorder', Recorder);
    vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = async () => ({ length: 1, numberOfChannels: 1, sampleRate: VOICE_RATE, getChannelData: () => new Float32Array([0.5]) }); });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } });
    try {
      const recording = await recordVoice();
      if (typeof recording === 'string') throw new Error(recording);
      Recorder.last.stop();   // the track ended: the recorder stops by itself
      const sent = await Promise.race([recording.stop(), new Promise<'never'>((r) => setTimeout(() => r('never'), 100))]);
      expect(sent).toBeInstanceOf(Blob);
    } finally { vi.unstubAllGlobals(); }
  });
});
