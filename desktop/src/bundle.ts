/**
 * The rules for the pages the app carries (docs/desktop.md, "The app's own pages"): which addresses of the server it answers itself,
 * what it lets through, and how it fills the page from the server's facts. No Electron here; `intercept.ts` does what these say.
 */

/** The pages' addresses and the script each one runs: the server's `Pages.All` (`Pages.cs`; a test keeps the two the same). */
export const ROUTES: readonly (readonly [page: string, path: RegExp])[] = [
  ['home', /^\/(c\/[^/]+)?$/], ['signin', /^\/sign-in$/], ['join', /^\/join(\/[^/]*)?$/], ['welcome', /^\/welcome$/], ['signup', /^\/sign-up$/],
  ['reset', /^\/reset(\/[^/]*)?$/], ['settings', /^\/settings(\/(profile|notifications|appearance|mystickers|privacy|account|encryption|invites|requests|members|stickers|contact|reports|storage))?$/],
  ['friends', /^\/friends$/], ['newgroup', /^\/groups\/new$/], ['add', /^\/add\/[^/]+$/], ['privacy', /^\/privacy$/], ['terms', /^\/terms$/],
  ['deleteaccount', /^\/delete-account$/], ['help', /^\/help$/], ['whatsnew', /^\/whats-new$/],
];

/** Addresses that moved (`Pages.Moved`). */
export const MOVED: Readonly<Record<string, string>> = { '/owner': '/settings/invites', '/owner/storage': '/settings/storage', '/settings/owner': '/settings/requests' };

/** What the web build put into the app (`build.mjs`): every file's address, and the version of the terms those pages show. */
export interface Manifest { files: string[]; terms: string }

/** The shell every page is made from; it is never served as a file. */
export const SHELL = '/pages/shell.html';

const TYPES: Readonly<Record<string, string>> = {
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};
export const typeOf = (path: string): string => TYPES[/\.[a-z0-9]+$/.exec(path)?.[0] ?? ''] ?? 'application/octet-stream';

/** The one worker the pages may start, which decodes a HEIC picture (src/Gom.Web/Scripts/heic/worker.ts). */
export const HEIC_WORKER = '/js/heic-worker.js';

/** What that worker may do, as the server says it of its own (SecurityHeaders.cs): run its WebAssembly, and nothing else. */
export const HEIC_WORKER_POLICY = "default-src 'none'; script-src 'wasm-unsafe-eval'";

/**
 * The policy on everything the app makes: scripts, styles and fonts only from the bundle's folders, nothing inline, no frame and no
 * worker but the HEIC decoder. `scripts`: the bundled scripts outside /js/, named one by one.
 */
export function policyFor(origin: string, scripts: readonly string[]): string {
  const socket = origin.replace(/^http/, 'ws');
  return `default-src 'none'; script-src ${[`${origin}/js/`, ...scripts.map((p) => origin + p)].join(' ')}; style-src ${origin}/css/; img-src 'self' data: blob:; media-src 'self' blob:; `
    + `font-src ${origin}/fonts/; connect-src 'self' ${socket}; manifest-src 'self'; worker-src ${origin}${HEIC_WORKER}; frame-src 'none'; object-src 'none'; form-action 'none'; `
    + `base-uri 'none'; frame-ancestors 'none'`;
}

/** What an answer under /api is given, whatever the server said: it can never run as a page. */
export const INERT_POLICY = "default-src 'none'; sandbox; frame-ancestors 'none'";

export type Decision =
  | { do: 'network' }                       // /api: the page's own request goes to the server as it is
  | { do: 'file'; path: string }
  | { do: 'page'; page: string }
  | { do: 'moved'; to: string }
  | { do: 'missing' }                       // not in this app: said so here, never asked of the server
  | { do: 'refuse'; why: string };

/** What to do with a request the page makes to the server's origin. */
export function decide(request: { path: string; method: string; type: string }, files: ReadonlySet<string>): Decision {
  const { path, method, type } = request;
  if (path.startsWith('/api/')) return type === 'Script' || type === 'Stylesheet' ? { do: 'refuse', why: `api as ${type}` } : { do: 'network' };
  if (method !== 'GET' && method !== 'HEAD') return { do: 'refuse', why: `${method} outside /api` };
  if (files.has(path) && path !== SHELL) return { do: 'file', path };
  if (type !== 'Document') return { do: 'missing' };
  const to = MOVED[path];
  if (to !== undefined) return { do: 'moved', to };
  const route = ROUTES.find(([, re]) => re.test(path));
  return route === undefined ? { do: 'missing' } : { do: 'page', page: route[0] };
}

/** An answer from /api that must not be used, or null: a redirect could lead anywhere, and a page would run as Gom's. */
export function refusedAnswer(status: number, type: string, disposition: string): string | null {
  if (status >= 300 && status < 400 && status !== 304) return `api redirect ${String(status)}`;
  return type === 'Document' && !/^attachment/i.test(disposition) ? 'api answer as a page' : null;
}

/** What `GET /api/client` said, as far as a page's shell needs it. */
export interface Facts {
  release: string; source: string; operator: string; proxy: string; backupDays: string; appPackage: string;
  limits: Record<string, unknown>;
}

const object = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** The facts in the server's answer, or null when it holds no limits. Every value is the server's and is trusted with nothing. */
export function parseFacts(answer: unknown): Facts | null {
  const o = object(answer);
  const limits = object(o?.['limits']);
  if (o === null || limits === null) return null;
  const said = (name: string): string => (typeof o[name] === 'string' ? o[name] : '');
  const source = said('source');
  return {
    release: said('release'), source: source.startsWith('https://') ? source : '', operator: said('operator'), proxy: said('proxy'),
    backupDays: said('backupDays'), appPackage: said('appPackage'), limits,
  };
}

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The page's HTML, filled as the server fills it (`Pages.Render`), and marked as the app's (`data-bundled`, `Scripts/bundled.ts`).
 * Two limits are the app's own whatever the server says: encryption is on, and the terms' version is that of the words bundled here.
 */
export function renderShell(template: string, page: string, facts: Facts, terms: string): string {
  const values: Record<string, string> = {
    page, limits: JSON.stringify({ ...facts.limits, encryption: true, termsVersion: terms }), operator: facts.operator, source: facts.source,
    proxy: facts.proxy, backupDays: facts.backupDays, version: facts.release, appPackage: facts.appPackage,
  };
  return template.replace('<body ', '<body data-bundled="1" ').replace(/\{(page|limits|operator|source|proxy|backupDays|version|appPackage)\}/g, (_, k: string) => escape(values[k]!));
}
