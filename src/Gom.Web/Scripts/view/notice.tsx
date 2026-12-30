/** A short sentence at the foot of the window that goes by itself (UX-40). One at a time: a new one takes the last one's place. */
import { render } from 'preact';

/** How long it stays. */
export const NOTICE_MS = 4000;

let host: HTMLDivElement | null = null;
let gone: ReturnType<typeof setTimeout> | undefined;

export function tell(words: string): void {
  if (host === null || !host.isConnected) {
    host = document.createElement('div');
    document.body.append(host);
  }
  const here = host;
  clearTimeout(gone);
  render(<div class="toast" role="status" data-notice=""><span>{words}</span></div>, here);
  gone = setTimeout(() => render(null, here), NOTICE_MS);
}
