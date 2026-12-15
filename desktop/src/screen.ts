import { mayUseBridge, originOf } from './guard.js';

/** One screen or window that can be shared; `thumbnail` is a small picture of it, as a data address (empty when there is none). */
export interface Source { id: string; name: string; kind: 'screen' | 'window'; thumbnail: string }

/** What a page asks when it wants to share (`getDisplayMedia`), and how it is answered: one source, or `null` for "nothing". */
export interface ShareRequest { securityOrigin: string; videoRequested: boolean }
export type ShareAnswer = (streams: { video: { id: string; name: string } } | null) => void;

export interface ShareDeps {
  /** The server's origin now in use, or null before one is known. */
  server(): string | null;
  /** True when the session is Wayland: the system's own dialog then does the choosing, and ours is never shown. */
  wayland: boolean;
  /** What can be shared now. On Wayland the system dialog is shown by this call and the one source chosen is returned. */
  sources(): Promise<Source[]>;
  /** Shows the picker and gives the id the person clicked, or null when they cancelled or closed it. */
  choose(sources: Source[]): Promise<string | null>;
  /** Once a source is picked, and before it is answered: offers sound from an app, if there is any way to. Never needed for the share to work. */
  sound(): Promise<void>;
}

/** A Wayland session: the compositor says so, and a display to talk to is set. Anything else is treated as X11. */
export const onWayland = (env: Readonly<Record<string, string | undefined>>): boolean =>
  env['XDG_SESSION_TYPE'] === 'wayland' && (env['WAYLAND_DISPLAY'] ?? '') !== '';

/**
 * Answers a page's request to share the screen. Only the server's own page is answered, for video, one request at a time; anything
 * that goes wrong (no sources, a cancelled dialog, a failing capture) is answered with "nothing", which the page takes as not sharing.
 * On X11 the person picks from our own window; on Wayland the system dialog has already picked, so the one source it returns is used.
 */
export function createShare(deps: ShareDeps): (request: ShareRequest, answer: ShareAnswer) => void {
  let busy = false;
  const pick = async (): Promise<Source | null> => {
    const sources = await deps.sources();
    let source: Source | null;
    if (deps.wayland) source = sources[0] ?? null;
    else if (sources.length === 0) source = null;
    else { const id = await deps.choose(sources); source = sources.find((s) => s.id === id) ?? null; }
    if (source !== null) await deps.sound().catch(() => undefined);
    return source;
  };
  return (request, answer) => {
    if (!mayUseBridge(originOf(request.securityOrigin), deps.server()) || !request.videoRequested || busy) { answer(null); return; }
    busy = true;
    void pick().then(
      (source) => { busy = false; answer(source === null ? null : { video: { id: source.id, name: source.name } }); },
      () => { busy = false; answer(null); },
    );
  };
}
