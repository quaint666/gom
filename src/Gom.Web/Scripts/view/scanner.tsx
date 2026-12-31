/** The camera looking for a linking code (docs/encryption.md §5): on only while this is on screen (E2E-21). */
import { useEffect, useRef } from 'preact/hooks';
import type { Encryption } from '../keys-gate.js';
import type * as Link from '../link/index.js';
import { say } from '../say.js';

export function Scanner({ encryption, wanted, found, noCamera, loadFailed, cancel }: {
  encryption: Encryption;
  /** Whether what a code says is the kind looked for. */
  wanted: (link: typeof Link, code: string) => boolean;
  found: (link: typeof Link, code: string) => void;
  noCamera: () => void;
  loadFailed: () => void;
  /** Also when the camera was stopped because the picture is no longer on screen. */
  cancel: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let over = false;
    let close: (() => void) | undefined;
    async function scan(): Promise<void> {
      let link: typeof Link;
      try { link = await encryption.loadLink(); } catch { loadFailed(); return; }
      if (over) return;
      try {
        const opened = await link.openScanner(video.current!, (code) => wanted(link, code), (code) => found(link, code), cancel);
        if (over) opened(); else close = opened;
      } catch {
        if (!over) noCamera();
      }
    }
    void scan();
    return () => { over = true; close?.(); };
  }, []);

  return (
    <>
      <video class="scanner" ref={video} muted playsInline aria-label={say.link.aim} />
      <p class="hint" role="status">{say.link.aim}</p>
      <button class="btn secondary" type="button" data-scan-cancel="" onClick={cancel}>{say.common.cancel}</button>
    </>
  );
}
