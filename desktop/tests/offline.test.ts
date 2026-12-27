import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { OFFLINE_PREFIX, isOfflineAddress, offlinePage, type OfflineWords } from '../src/offline.js';
import { STRINGS } from '../src/strings.js';

const words: OfflineWords = {
  lang: 'en', title: 'Gom: no connection', networkTitle: 'No connection', networkLead: 'Check your connection.', serverTitle: 'Gom is taking a short rest',
  serverLead: 'The server is not answering.', retry: 'Try again', changeServer: 'Change server…', waiting: 'Trying again in {n} s', trying: 'Trying again…',
};
const html = (server: string, wait = 15): string => decodeURIComponent(offlinePage(words, server, wait).slice(OFFLINE_PREFIX.length));

describe('offlinePage', () => {
  it('PLT-20: is an address of its own the window can load, with the words, both cases, the buttons and the server', () => {
    expect(offlinePage(words, 'https://gom.example.org', 5)).toMatch(/^data:text\/html;charset=utf-8,/);
    const page = html('https://gom.example.org');
    for (const text of ['No connection', 'Gom is taking a short rest', 'Check your connection.', 'The server is not answering.', 'Try again', 'Change server…', 'https://gom.example.org']) {
      expect(page, text).toContain(text);
    }
    expect(page).toContain('<html lang="en">');
    expect(decodeURIComponent(offlinePage({ ...words, lang: 'vi' }, 'https://x.example', 1).slice(OFFLINE_PREFIX.length))).toContain('<html lang="vi">');
    expect(page).toContain('<title>Gom: no connection</title>');
    // The server case is what a page without script says: every element of the network case starts hidden.
    expect(page.match(/data-case="network"/g)).toHaveLength(3);
    expect(page.match(/data-case="network" hidden/g)).toHaveLength(3);
    expect(page.match(/data-case="server"[^>]*hidden/g)).toBeNull();
    expect(page).toContain('data-waiting="Trying again in {n} s"');
  });
  it('PLT-20: carries the seconds until the next try, never a negative or a fraction', () => {
    expect(html('https://x.example', 15)).toContain('data-wait="15"');
    expect(html('https://x.example', 0.4)).toContain('data-wait="0"');
    expect(html('https://x.example', -3)).toContain('data-wait="0"');
  });
  // no requirement: the safety and look of the app's own page
  it('shows an address and words written as markup as text', () => {
    const page = html('https://x.example/"><img src=x onerror=alert(1)>');
    expect(page).not.toContain('<img');
    expect(page).toContain('&lt;img');
    const escaped = decodeURIComponent(offlinePage({ ...words, retry: '"><b>x</b>' }, 'https://x.example', 1).slice(OFFLINE_PREFIX.length));
    expect(escaped).not.toContain('<b>x');
  });
  // no requirement: the safety and look of the app's own page
  it('lets only its own script run, named by its hash, and nothing else load or connect', () => {
    const page = html('https://gom.example.org');
    const csp = /Content-Security-Policy" content="([^"]+)"/.exec(page)![1]!;
    expect(csp).toMatch(/^default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-[A-Za-z0-9+/=]+'$/);
    expect(csp).not.toContain("script-src 'unsafe-inline'");
    expect(page.toLowerCase().split('<script')).toHaveLength(2);   // exactly one script, in any letter case
    expect(page).not.toContain(' onclick=');
  });
  // no requirement: the safety and look of the app's own page
  it('is told apart from every other address by its start', () => {
    expect(isOfflineAddress(offlinePage(words, 'https://gom.example.org', 1))).toBe(true);
    expect(isOfflineAddress('https://gom.example.org/')).toBe(false);
    expect(isOfflineAddress('data:text/html,<script>')).toBe(false);
    expect(isOfflineAddress('')).toBe(false);
  });
  // no requirement: the safety and look of the app's own page
  it('is dark by the system, with the web look (jade button, tinted icon circle) in its default colours', () => {
    const page = html('https://gom.example.org');
    expect(page).toContain('color-scheme:light dark');
    expect(page).toContain('light-dark(');
    // The default pair's tokens (Styles/00-tokens.css, Ngọc): kept the same here by this test.
    const tokens = readFileSync(new URL('../../src/Gom.Web/Styles/00-tokens.css', import.meta.url), 'utf8');
    const ngoc = /:root, \[data-palette="ngoc"\] \{([^}]+)\}/.exec(tokens)![1]!;
    for (const [name, light, dark] of [['bg', '#F5ECDC', '#101818'], ['muted', '#5E574D', '#B3C2BE'], ['tint', '#D8E0D8', '#304643'], ['tint-text', '#23534C', '#A0D1C8'], ['link', '#2F6F66', '#80C2B5']] as const) {
      expect(page, name).toContain(`--${name}:light-dark(${light},${dark})`);
      expect(ngoc, name).toContain(`--${name}: light-dark(${light}`);
      expect(ngoc, name).toContain(dark);
    }
    expect(page).toContain('--btn:#2F6F66');
    expect(ngoc).toContain('--btn: #2F6F66');
  });
  it('PLT-5: has its words in both languages, the same ones as the web page\'s', () => {
    for (const language of ['vi', 'en'] as const) {
      const s = STRINGS[language];
      for (const value of [s.offlineTitle, s.offlineNetworkTitle, s.offlineNetworkLead, s.offlineServerTitle, s.offlineServerLead, s.offlineRetry, s.offlineWaiting, s.offlineTrying]) expect(value).not.toBe('');
      expect(s.offlineWaiting).toContain('{n}');
    }
    const web = readFileSync(new URL('../../src/Gom.Web/wwwroot/offline.js', import.meta.url), 'utf8');
    for (const text of [STRINGS.en.offlineNetworkTitle, STRINGS.en.offlineServerTitle, STRINGS.en.offlineNetworkLead, STRINGS.en.offlineServerLead, STRINGS.vi.offlineNetworkTitle, STRINGS.vi.offlineServerTitle,
      STRINGS.vi.offlineNetworkLead, STRINGS.vi.offlineServerLead, STRINGS.en.offlineRetry, STRINGS.vi.offlineRetry, STRINGS.en.offlineTrying, STRINGS.vi.offlineTrying]) {
      expect(web, text).toContain(`'${text}'`);   // the whole quoted string, not a part of a longer one
    }
  });
});

/** The page's own script run over what the page holds: as much of a window as it uses, made from the page's own markup. */
function opened(wait: number, onLine = true, bridge = true) {
  const page = html('https://gom.example.org', wait);
  const script = page.slice(page.indexOf('<script>') + '<script>'.length, page.lastIndexOf('</script>'));
  const cases = [...page.matchAll(/data-case="(\w+)"( hidden)?/g)].map((m) => ({ dataset: { case: m[1]! }, hidden: m[2] !== undefined }));
  const button = () => { const run: (() => void)[] = []; return { addEventListener: (_: string, f: () => void) => run.push(f), click: () => run.forEach((f) => f()) }; };
  const [retry, server] = [button(), button()];
  const said = (name: string) => new RegExp(`data-${name}="([^"]*)"`).exec(page)![1]!;
  const status = { textContent: '', dataset: { waiting: said('waiting'), trying: said('trying') } };
  const heard: Record<string, () => void> = {};
  const later: { run: () => void; ms: number }[] = [];
  const asked: string[] = [];
  const navigator = { onLine };
  const window = bridge ? { gomOffline: { act: (what: string) => { asked.push(what); } } } : {};
  runInNewContext(script, {
    window, navigator, addEventListener: (name: string, f: () => void) => { heard[name] = f; }, setTimeout: (run: () => void, ms: number) => { later.push({ run, ms }); },
    document: { body: { dataset: { wait: said('wait') } }, querySelectorAll: () => cases, querySelector: (what: string) => ({ '[data-status]': status, '[data-retry]': retry, '[data-server]': server })[what] },
  });
  return {
    page, script, asked, status, retry, server,
    shown: () => [...new Set(cases.filter((c) => !c.hidden).map((c) => c.dataset.case))],
    second: () => { const { run, ms } = later.shift()!; run(); return ms; }, waits: () => later.length,
    network: (on: boolean) => { navigator.onLine = on; heard[on ? 'online' : 'offline']!(); },
  };
}

describe('the "cannot connect" page as it runs', () => {
  it('PLT-20: its script is the one its policy lets run', () => {
    const { page, script } = opened(5);
    expect(page).toContain(`script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'`);
  });

  it('PLT-5: says there is no network when the computer has none, and that the server is not answering when it has', () => {
    expect(opened(5, false).shown()).toEqual(['network']);
    const page = opened(5, true);
    expect(page.shown()).toEqual(['server']);
    page.network(false);
    expect(page.shown()).toEqual(['network']);
    expect(page.asked).toEqual([]);
  });

  it('PLT-5: counts the wait down each second, then says it is trying', () => {
    const page = opened(3);
    const lines = [page.status.textContent];
    while (page.waits() > 0) { expect(page.second()).toBe(1000); lines.push(page.status.textContent); }
    expect(lines).toEqual(['Trying again in 3 s', 'Trying again in 2 s', 'Trying again in 1 s', 'Trying again…']);
    expect(opened(0).status.textContent).toBe('Trying again…');
  });

  it('PLT-20: its two buttons ask the app to try again or to change the server, and so does the network coming back', () => {
    const page = opened(60, false);
    page.retry.click();
    page.server.click();
    expect(page.asked).toEqual(['retry', 'server']);
    page.network(true);
    expect(page.asked).toEqual(['retry', 'server', 'retry']);
    expect(page.shown()).toEqual(['server']);
    // With no app behind it a press does nothing, and breaks nothing.
    expect(() => opened(1, true, false).retry.click()).not.toThrow();
  });
});
