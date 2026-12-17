import * as icons from '../view/icons.js';
import { inLit } from '../view/inlit.js';
import { say } from '../say.js';
import { VOICE_SECONDS, voiceStamp, type Recording } from '../voice.js';
import { clockOf } from './audio.js';
import type { Page } from './page.js';

/** A voice message being recorded in a conversation: `recorder` is null while the browser asks for the microphone; `seconds` counts up to the limit. */
interface VoiceRecording { conversation: string; recorder: Recording | null; seconds: number; timer: number | null }
/** What recording needs from the composer around it. */
export interface VoiceContext {
  thread(conversation: string): { editing: unknown; draft: string; tray: unknown[] };
  /** A panel open under the composer goes away. */
  closePanels(): void;
  /** Says why it could not record. */
  note(words: string): void;
  /** Puts the finished recording on its way. */
  send(conversation: string, name: string, file: File): void;
}

/** Recording a voice message: the microphone button's rule, the bar that takes the composer's place, and the recorder. */
export function createVoiceBar(page: Page, chat: VoiceContext) {
  const { deps, update } = page;
  let recording: VoiceRecording | null = null;

  // ---- voice messages

  /** The microphone takes the send button's place while there is nothing to send, as in Messenger: the composer keeps its width. */
  const voiceOffered = (t: ReturnType<VoiceContext['thread']>): boolean => deps.recordVoice !== undefined && t.editing === null && t.draft.trim() === '' && t.tray.length === 0;

  /** Where the composer was: throw it away, how long so far out of the most, and send. */
  const recordingBar = (r: VoiceRecording) => inLit(() => (
    <div class="composer recbar" data-recording="" role="group" aria-label={say.chat.recordingVoice}>
      <button class="ib" type="button" data-voice-cancel="" aria-label={say.chat.discardVoice} onClick={cancelVoice}>{icons.trash()}</button>
      <span class="rec-dot" aria-hidden="true" />
      <span class="rec-time" data-voice-time="" role="timer">{clockOf(r.seconds)} / {clockOf(VOICE_SECONDS)}</span>
      <button class="send" type="button" data-voice-send="" aria-label={say.chat.sendVoice} disabled={r.recorder === null} onClick={() => void finishVoice()}>{icons.send()}</button>
    </div>
  ));

  /** Asks for the microphone and starts recording in this conversation; a "no" says why, in words. */
  async function startVoice(id: string): Promise<void> {
    if (recording !== null || deps.recordVoice === undefined || chat.thread(id).editing !== null) return;
    const r: VoiceRecording = { conversation: id, recorder: null, seconds: 0, timer: null };
    recording = r;
    chat.closePanels();
    update();
    const started = await deps.recordVoice();
    if (recording !== r) { if (typeof started !== 'string') started.cancel(); return; }   // thrown away while the browser was asking
    if (typeof started === 'string') {
      recording = null;
      chat.note(started === 'denied' ? say.chat.micDenied : say.chat.voiceUnsupported);
      update();
      return;
    }
    r.recorder = started;
    r.timer = deps.timer.set(tick, 1000);
    update();
    function tick(): void {
      if (recording !== r) return;
      r.seconds++;
      if (r.seconds >= VOICE_SECONDS) { void finishVoice(); return; }
      r.timer = deps.timer.set(tick, 1000);
      update();
    }
  }

  function cancelVoice(): void {
    const r = recording;
    if (r === null) return;
    recording = null;
    if (r.timer !== null) deps.timer.clear(r.timer);
    r.recorder?.cancel();
    update();
  }

  /** Stops recording and sends it: it goes up through the tray, so a failure there can be tried again, and is sent once it is up. */
  async function finishVoice(): Promise<void> {
    const r = recording;
    if (r === null || r.recorder === null) return;
    recording = null;
    if (r.timer !== null) deps.timer.clear(r.timer);
    update();
    const sound = await r.recorder.stop();
    if (sound === null) { chat.note(say.chat.voiceFailed); update(); return; }
    const name = say.chat.voiceFileName(voiceStamp(deps.now()));
    chat.send(r.conversation, name, new File([sound], name, { type: 'audio/wav' }));
  }

  return {
    offered: voiceOffered,
    /** The recording going on, if any. */
    current: (): VoiceRecording | null => recording,
    bar: recordingBar,
    start: startVoice,
    cancel: cancelVoice,
  };
}
