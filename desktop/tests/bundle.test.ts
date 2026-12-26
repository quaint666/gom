import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HEIC_WORKER_POLICY, MOVED, ROUTES, SHELL, decide, parseFacts, policyFor, refusedAnswer, renderShell } from '../src/bundle.js';
// @ts-expect-error the build's own module, plain JavaScript
import { termsVersion } from '../web.mjs';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const files = new Set(['/js/main.js', '/theme-init.js', '/css/gom.css', SHELL]);
const asked = (path: string, type = 'Document', method = 'GET') => decide({ path, method, type }, files);

describe('what the app answers itself', () => {
  it('PLT-47: lets only /api through to the server: everything else is its own file, its own page, or a refusal made here', () => {
    expect(asked('/api/me', 'XHR')).toEqual({ do: 'network' });
    expect(asked('/api/session', 'XHR', 'POST')).toEqual({ do: 'network' });
    expect(asked('/js/main.js', 'Script')).toEqual({ do: 'file', path: '/js/main.js' });
    for (const [path, type] of [['/js/evil.js', 'Script'], ['/sw.js', 'Script'], ['/evil', 'Document'], ['/pages/shell.html', 'Script'], ['/stickers/x.svg', 'Image']] as const) {
      expect(asked(path, type), path).toEqual({ do: 'missing' });
    }
    expect(asked('/pages/shell.html')).toEqual({ do: 'missing' });
    expect(asked('/sign-in', 'Document', 'POST')).toEqual({ do: 'refuse', why: 'POST outside /api' });
    for (const type of ['Script', 'Stylesheet']) expect(asked('/api/js', type).do).toBe('refuse');
  });

  it('PLT-47: refuses a redirect from /api, and an /api answer shown as a page unless it is a download', () => {
    for (const status of [301, 302, 303, 307, 308]) expect(refusedAnswer(status, 'XHR', '')).not.toBeNull();
    expect(refusedAnswer(200, 'Document', '')).not.toBeNull();
    expect(refusedAnswer(200, 'Document', 'attachment; filename=a.html')).toBeNull();
    expect(refusedAnswer(200, 'XHR', '')).toBeNull();
    expect(refusedAnswer(304, 'XHR', '')).toBeNull();
  });

  it('PLT-47: allows scripts only from the bundle\'s folders, nothing inline, one worker and no frame', () => {
    const policy = policyFor('https://gom.example', ['/theme-init.js']);
    expect(policy).toContain("default-src 'none'; script-src https://gom.example/js/ https://gom.example/theme-init.js;");
    expect(policy).toContain("connect-src 'self' wss://gom.example;");
    for (const part of ["worker-src https://gom.example/js/heic-worker.js;", "frame-src 'none'", "object-src 'none'"]) expect(policy).toContain(part);
    expect(policy).not.toContain('unsafe');
  });

  it('MED-30: lets the HEIC decoder\'s worker run its WebAssembly and nothing else, as the server does', () => {
    expect(HEIC_WORKER_POLICY).toBe("default-src 'none'; script-src 'wasm-unsafe-eval'");
    expect(read('src/Gom.Web/Auth/SecurityHeaders.cs')).toContain(`"${HEIC_WORKER_POLICY}"`);
  });

  // A picture of an encrypted chat is opened on this device and shown from an address the page made (blob:).
  it('E2E-77: lets a page show and play what it opened itself, and nothing from elsewhere', () => {
    const policy = policyFor('https://gom.example', []);
    expect(policy).toContain("img-src 'self' data: blob:; media-src 'self' blob:;");
  });
});

describe('the pages and addresses, which the server has too', () => {
  const pagesCs = read('src/Gom.Web/Pages.cs');
  const sections = /SettingsSections = \[([^\]]*)\]/.exec(pagesCs)![1]!.match(/[a-z]+/g)!;

  it('PLT-47: has every page of the server\'s, with the same script', () => {
    const listed = [...pagesCs.matchAll(/new\(\$?"([^"]*)", "([a-z]+)"\)/g)].map(([, route, page]) => ({ route: route!, page: page! }));
    expect(listed.length).toBeGreaterThan(15);
    for (const { route, page } of listed) {
      const examples = route.includes('section') ? sections.map((s) => `/settings/${s}`) : [route.replace(/\{[^}]*\}/g, 'x')];
      for (const path of examples) expect(asked(path), path).toEqual({ do: 'page', page });
    }
    expect(asked('/settings/nothing')).toEqual({ do: 'missing' });
    expect(new Set(ROUTES.map(([page]) => page))).toEqual(new Set(listed.map((l) => l.page)));
  });

  it('PLT-47: sends a moved address on as the server does', () => {
    const moved = Object.fromEntries([...pagesCs.matchAll(/\["(\/[^"]*)"\] = "(\/[^"]*)"/g)].map(([, from, to]) => [from!, to!]));
    expect(MOVED).toEqual(moved);
    expect(asked('/owner')).toEqual({ do: 'moved', to: '/settings/invites' });
  });
});

describe('the page\'s shell', () => {
  const template = read('src/Gom.Web/wwwroot/pages/shell.html');
  const facts = parseFacts({ release: '9.0.0', source: 'https://example.test/gom', operator: '"><script>x</script>', proxy: 'p', backupDays: '14', appPackage: 'com.example.gom', limits: { encryption: false, termsVersion: '2000-01-01', messageChars: 5 } })!;
  const html = renderShell(template, 'home', facts, '2026-02-03');
  const attribute = (name: string): string => new RegExp(` data-${name}="([^"]*)"`).exec(html)![1]!.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');

  it('PLT-48: has encryption on and the bundled terms\' version, whatever the server says', () => {
    expect(JSON.parse(attribute('limits'))).toEqual({ encryption: true, termsVersion: '2026-02-03', messageChars: 5 });
  });

  it('PLT-47: is filled with the server\'s facts as text only, and marked as the app\'s', () => {
    expect(html).toContain('<body data-bundled="1" data-page="home"');
    expect(html).not.toContain('<script>x');
    expect([attribute('operator'), attribute('source'), attribute('proxy'), attribute('backup-days'), attribute('version'), attribute('app-package')])
      .toEqual(['"><script>x</script>', 'https://example.test/gom', 'p', '14', '9.0.0', 'com.example.gom']);
    expect(html).not.toMatch(/\{(page|limits|operator|source|proxy|backupDays|version|appPackage)\}/);
  });

  it('PLT-47: takes no source address that is not https, and no answer without limits', () => {
    expect(parseFacts({ source: 'javascript:alert(1)', limits: {} })!.source).toBe('');
    for (const bad of [null, 'x', [], {}, { limits: [] }]) expect(parseFacts(bad)).toBeNull();
  });

  it('PLT-48: reads the terms\' version from where the server has it', () => {
    expect((termsVersion as () => string)()).toBe(/Version = "([^"]+)"/.exec(read('src/Gom.Web/Auth/Terms.cs'))![1]);
  });
});
