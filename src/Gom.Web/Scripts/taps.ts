/**
 * A tapped web notification, with Gom already open: the service worker asks the window to show the place, so the page is not loaded
 * again (a call would hang up, and files waiting to be sent would be lost). It answers whether it could; if not, the worker loads it.
 */
const PLACE = /^(\/|\/friends|\/settings\/(owner|contact)|\/c\/[0-9a-f-]{36})$/i;

export function listenForTaps(worker: ServiceWorkerContainer, show: (path: string) => boolean): void {
  worker.addEventListener('message', (event: MessageEvent) => {
    const path = (event.data as { open?: unknown } | null)?.open;
    if (typeof path === 'string' && PLACE.test(path)) event.ports[0]?.postMessage(show(path));
  });
  worker.startMessages?.();
}
