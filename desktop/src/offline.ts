/** The words of the page shown while the server cannot be reached. */
export interface OfflineWords { title: string; lead: string; hint: string }

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The app's own page for a server that cannot be reached, as an address the window can load (nothing is read from disk, and the
 * page has no script and no way out). The server's address is shown escaped, since it is what the person typed.
 */
export function offlinePage(words: OfflineWords, server: string): string {
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escape(words.title)}</title>` +
    '<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#fcf8f1;color:#2b2723}' +
    'main{max-width:34em;padding:24px}h1{font-size:22px;margin:0 0 12px}p{margin:0 0 10px}code{background:#efe8dc;padding:2px 6px;border-radius:5px}</style></head>' +
    `<body><main><h1>${escape(words.lead)}</h1><p><code>${escape(server)}</code></p><p>${escape(words.hint)}</p></main></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
