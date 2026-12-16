import { createHash } from 'node:crypto';

/** The words of the page shown while the server cannot be reached (`Strings`' offline words, and the "Change server…" of the tray). */
export interface OfflineWords {
  /** The page's language (`vi` or `en`), for the reader's tools. */
  lang: string;
  title: string;
  networkTitle: string;
  networkLead: string;
  serverTitle: string;
  serverLead: string;
  retry: string;
  changeServer: string;
  /** The status line while waiting; `{n}` is the seconds left. */
  waiting: string;
  trying: string;
}

/** What every address of the page starts with: the shell answers the page's two buttons only from an address that does. */
export const OFFLINE_PREFIX = 'data:text/html;charset=utf-8,';
export const isOfflineAddress = (address: string): boolean => address.startsWith(OFFLINE_PREFIX);

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The page's own script: shows "no network" when the computer says it is offline (as the web page does) and the server case otherwise,
 * counts the wait down, asks the shell to try again at once when the network returns, and wires its two buttons to the shell. It has no
 * words of its own (they are in the page's attributes) and no way out of the page; the policy lets only this exact script run.
 */
const SCRIPT = `(function () {
  var act = function (what) { if (window.gomOffline) window.gomOffline.act(what); };
  var cases = function () {
    var off = navigator.onLine === false;
    document.querySelectorAll('[data-case]').forEach(function (e) { e.hidden = e.dataset.case !== (off ? 'network' : 'server'); });
  };
  var status = document.querySelector('[data-status]');
  var left = Number(document.body.dataset.wait) || 0;
  var tick = function () {
    if (left > 0) { status.textContent = status.dataset.waiting.replace('{n}', String(left)); left--; setTimeout(tick, 1000); }
    else status.textContent = status.dataset.trying;
  };
  document.querySelector('[data-retry]').addEventListener('click', function () { act('retry'); });
  document.querySelector('[data-server]').addEventListener('click', function () { act('server'); });
  addEventListener('online', function () { cases(); act('retry'); });
  addEventListener('offline', cases);
  cases();
  tick();
})();`;
const SCRIPT_HASH = createHash('sha256').update(SCRIPT).digest('base64');

/**
 * The colours of the pages' default look (Ngọc: `Styles/00-tokens.css`), light and dark by the system; this page cannot load the
 * stylesheet, so they are written here, and `offline.test.ts` keeps the ones that matter the same as the tokens'.
 */
const STYLE = `:root{color-scheme:light dark;--bg:light-dark(#F5ECDC,#101818);--text:light-dark(#26231F,#F0F4F1);--muted:light-dark(#5E574D,#B3C2BE);--btn:#2F6F66;--btn-hover:light-dark(#255750,#488078);--on-btn:#FFFFFF;--link:light-dark(#2F6F66,#80C2B5);--tint:light-dark(#D8E0D8,#304643);--tint-text:light-dark(#23534C,#A0D1C8)}` +
  'body{font:16px/1.5 system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--text)}' +
  'main{inline-size:100%;max-inline-size:440px;padding:24px 18px;display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center}' +
  '[hidden]{display:none!important}' +
  '.big-icon{inline-size:72px;block-size:72px;display:grid;place-items:center;border-radius:50%;background:var(--tint);color:var(--tint-text)}' +
  '.big-icon svg{inline-size:34px;block-size:34px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}' +
  'h1{font-size:20px;margin:0}p{margin:0}.lead{color:var(--muted);font-size:15px}.addr{color:var(--muted);font-size:13px}' +
  'code{background:var(--tint);color:var(--tint-text);padding:2px 6px;border-radius:5px}' +
  '.btn{inline-size:100%;min-block-size:48px;border:0;border-radius:8px;background:var(--btn);color:var(--on-btn);font:inherit;font-size:16px;font-weight:600;cursor:pointer}.btn:hover{background:var(--btn-hover)}' +
  '.hint{color:var(--muted);font-size:13px}' +
  '.linkish{min-block-size:44px;padding:0;border:0;background:none;color:var(--link);font:inherit;font-size:14px;font-weight:600;text-decoration:underline;cursor:pointer}';

const WIFI_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 8.8a15 15 0 0120 0"/><path d="M5 12.5a10 10 0 0114 0"/><path d="M8.5 16a5 5 0 017 0"/><path d="M12 19.5h.01"/><path d="M3 3l18 18"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 100 18 9 9 0 000-18z"/><path d="M12 7v5l3 2"/></svg>';

/**
 * The app's own page for a server that cannot be reached (a refused or lost connection, or an answer that says it is away: 502, 503,
 * 504, 530), as an address the window can load: nothing is read from disk. It looks like the web page's (`wwwroot/offline.html`):
 * two cases, a button, the wait counting down, and the desktop's own "Change server…". The server's address is shown escaped, since it
 * is what the person typed. `waitSeconds` is how long until the app tries again by itself.
 */
export function offlinePage(words: OfflineWords, server: string, waitSeconds: number): string {
  const html = `<!doctype html><html lang="${escape(words.lang)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${SCRIPT_HASH}'">` +
    `<title>${escape(words.title)}</title><style>${STYLE}</style></head><body data-wait="${String(Math.max(0, Math.round(waitSeconds)))}"><main>` +
    `<div class="big-icon" data-case="network" hidden>${WIFI_OFF}</div><div class="big-icon" data-case="server">${CLOCK}</div>` +
    `<h1 data-case="network" hidden>${escape(words.networkTitle)}</h1><h1 data-case="server">${escape(words.serverTitle)}</h1>` +
    `<p class="lead" data-case="network" hidden>${escape(words.networkLead)}</p><p class="lead" data-case="server">${escape(words.serverLead)}</p>` +
    `<p class="addr"><code>${escape(server)}</code></p>` +
    `<button class="btn" type="button" data-retry>${escape(words.retry)}</button>` +
    `<p class="hint" data-status role="status" data-waiting="${escape(words.waiting)}" data-trying="${escape(words.trying)}"></p>` +
    `<button class="linkish" type="button" data-server>${escape(words.changeServer)}</button>` +
    `</main><script>${SCRIPT}</script></body></html>`;
  return `${OFFLINE_PREFIX}${encodeURIComponent(html)}`;
}
