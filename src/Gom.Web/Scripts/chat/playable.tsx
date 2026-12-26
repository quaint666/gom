/**
 * A video this browser cannot play (MED-9): the player reports an error, or loads and has no picture (a codec it cannot decode,
 * with only the sound played, or nothing). Either way `instead` is drawn in its place, saying so.
 */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { Attachment } from '../api.js';
import { say } from '../say.js';
import * as icons from '../view/icons.js';

/** What the player takes to be watched. */
export interface Watch {
  onError: () => void;
  onLoadedMetadata: (event: { currentTarget: HTMLVideoElement }) => void;
}

export function Playable({ instead, children }: { instead: () => ComponentChildren; children: (watch: Watch) => ComponentChildren }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <>{instead()}</>;
  return <>{children({ onError: () => setFailed(true), onLoadedMetadata: (e) => { if (e.currentTarget.videoWidth === 0) setFailed(true); } })}</>;
}

/** The download offered in place of a readable chat's video. */
export const unplayableLink = (a: Attachment) => (
  <a class="filecard" href={`/api/attachments/${a.id}`} download={a.name} data-video-download={a.id}>{icons.film()}
    <span class="fi"><b>{a.name}</b><small>{say.chat.videoCannotPlay}</small></span>{icons.download()}</a>
);
