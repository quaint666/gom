// The web app in real Safari (safari.yml): on macOS, and on an iPhone simulator. Plain WebDriver over HTTP, no packages.
//
//   node .github/safari/check.mjs macos|ios
//
// Wants, from setup.sh: SAFARI_WORK (holding site/, site.pem, site.key, uploads/), ConnectionStrings__Default on an empty,
// migrated database, and NODE_EXTRA_CA_CERTS. SIMULATOR_UDID for ios. It starts and stops the server itself. For a rehearsal
// away from a Mac: WEBDRIVER_URL of a driver already running, and WEBDRIVER_CAPS as JSON.
// The accounts are made up, and everything is thrown away with the runner.
//
// Requirement: PLT-1, E2E-3, E2E-38, PLT-24
import { spawn } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const target = process.argv[2];
if (target !== 'macos' && target !== 'ios') throw new Error('usage: check.mjs macos|ios');
const work = process.env.SAFARI_WORK;
const shots = join(work, 'screenshots');
mkdirSync(shots, { recursive: true });

const PORT = 5443;
// Two names for one server are two origins: each keeps its own cookie and keys, so one Safari holds both people.
const HERE = `https://localhost:${PORT}`;
const THERE = `https://127.0.0.1:${PORT}`;
const PASSWORD = 'safari-check-only-not-a-secret';
const PEOPLE = { an: 'safari_an', binh: 'safari_binh' };
const WAIT_MS = 45_000;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (what, ask, ms = WAIT_MS) => {
  const end = Date.now() + ms;
  let last;
  do {
    try { const got = await ask(); if (got) return got; } catch (error) { last = error; }
    await sleep(250);
  } while (Date.now() < end);
  throw new Error(`not seen within ${ms / 1000} s: ${what}${last ? ` (${last.message})` : ''}`);
};

// ---- the server ----

const secret = randomBytes(32).toString('base64');
let server = null;
async function serve(encryption) {
  if (server !== null) {
    const gone = new Promise((done) => server.once('exit', done));
    server.kill('SIGTERM');
    await gone;
  }
  const log = createWriteStream(join(shots, `server-encryption-${encryption ? 'on' : 'off'}.log`));
  server = spawn('dotnet', ['Gom.Web.dll', '--urls', HERE], {
    cwd: join(work, 'site'),
    env: {
      ...process.env,
      Kestrel__Certificates__Default__Path: join(work, 'site.pem'),
      Kestrel__Certificates__Default__KeyPath: join(work, 'site.key'),
      Auth__AllowedOrigins__0: HERE,
      Auth__AllowedOrigins__1: THERE,
      Owner__GomId: 'safari_owner',
      Owner__Password: PASSWORD,
      TwoStep__EncryptionKey: secret,
      Uploads__Path: join(work, 'uploads'),
      Encryption__Enabled: String(encryption),
    },
  });
  server.stdout.pipe(log);
  server.stderr.pipe(log);
  await until('the server answers', async () => (await fetch(`${HERE}/healthz`)).ok, 90_000);
}

// ---- people, made through the API as a page would ----

async function call(who, method, path, body, headers = {}) {
  const answer = await fetch(HERE + path, {
    method,
    headers: { Origin: HERE, ...(who.cookie ? { Cookie: who.cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await answer.text();
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text}`);
  const cookie = answer.headers.getSetCookie().find((c) => c.startsWith('__Host-gom='));
  if (cookie) who.cookie = cookie.split(';')[0];
  return text ? JSON.parse(text) : null;
}

// The owner's invites need two-step sign-in (OWN-11): RFC 6238's own made-up key.
const TWO_STEP_KEY = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
function totp(step) {
  const bits = [...TWO_STEP_KEY].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', key).update(counter).digest();
  return String((digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function people() {
  const owner = {};
  const signIn = (code) => call(owner, 'POST', '/api/session', { gomId: 'safari_owner', password: PASSWORD, ...(code ? { code } : {}) });
  await signIn();
  const step = Math.floor(Date.now() / 30_000);
  await call(owner, 'PUT', '/api/me/two-step', { key: TWO_STEP_KEY, code: totp(step), password: PASSWORD });
  await signIn(totp(step + 1));
  const termsVersion = /termsVersion&quot;:&quot;([0-9-]+)&quot;/.exec(await (await fetch(`${HERE}/sign-in`)).text())?.[1];
  const made = {};
  for (const [name, gomId] of Object.entries(PEOPLE)) {
    const { token } = await call(owner, 'POST', '/api/invites', { days: 1, uses: 1 });
    made[name] = {};
    await call(made[name], 'POST', '/api/join', { gomId, password: PASSWORD, displayName: name === 'an' ? 'An' : 'Binh', acceptTerms: true, acceptTransfer: true, termsVersion }, { 'Gom-Link': token });
  }
  await call(made.an, 'POST', '/api/friends/requests', { gomId: PEOPLE.binh });
  await call(made.binh, 'POST', `/api/friends/requests/${PEOPLE.an}/accept`);
  const chat = (await call(made.an, 'POST', '/api/conversations/direct', { gomId: PEOPLE.binh })).id;
  await say(made.binh, chat, 'xin chao');
  return { ...made, chat };
}
const say = (who, chat, body) => call(who, 'POST', `/api/conversations/${chat}/messages`, { clientId: randomUUID(), body });
const stored = async (who, chat) => (await call(who, 'GET', `/api/conversations/${chat}/messages`)).messages;

// ---- Safari ----

const driverUrl = process.env.WEBDRIVER_URL ?? 'http://127.0.0.1:4444';
let driver = null;
let session = null;
async function wd(method, path, body) {
  const answer = await fetch(driverUrl + path, { method, body: body ? JSON.stringify(body) : undefined, headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(180_000) });
  const { value } = await answer.json();
  if (value?.error) throw new Error(`${value.error}: ${value.message}`);
  return value;
}
const at = (method, path, body) => wd(method, `/session/${session}${path}`, body);

async function open() {
  const caps = process.env.WEBDRIVER_CAPS ? JSON.parse(process.env.WEBDRIVER_CAPS)
    : target === 'ios' ? { browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceUDID': process.env.SIMULATOR_UDID }
    : { browserName: 'safari' };
  // The first session on a simulator that has just booted often fails, and can take safaridriver with it: each try has its own.
  for (let attempt = 1; ; attempt++) {
    try {
      if (!process.env.WEBDRIVER_URL) {
        driver?.kill();
        driver = spawn('safaridriver', ['-p', '4444'], { stdio: 'inherit' });
        await until('safaridriver listens', async () => (await wd('GET', '/status')) !== undefined);
      }
      const made = await wd('POST', '/session', { capabilities: { alwaysMatch: caps } });
      session = made.sessionId;
      return `${made.capabilities.browserName} ${made.capabilities.browserVersion} on ${made.capabilities.platformName} ${made.capabilities['safari:platformVersion'] ?? ''}`.trim();
    } catch (error) {
      if (attempt === 4) throw error;
      console.log(`no session yet (${error.message}); trying again`);
      await sleep(20_000);
    }
  }
}

const run = (script, ...args) => at('POST', '/execute/sync', { script, args });
const element = async (css) => Object.values(await until(css, () => at('POST', '/element', { using: 'css selector', value: css })))[0];
const click = async (css) => at('POST', `/element/${await element(css)}/click`, {});
const type = async (css, text) => at('POST', `/element/${await element(css)}/value`, { text, value: [...text] });
const seen = (css) => until(css, () => run('return document.querySelector(arguments[0]) !== null', css));
const words = (text, where = '.thread-pane .txt') => until(`"${text}" on screen`, () => run('return [...document.querySelectorAll(arguments[0])].some((e) => e.textContent.includes(arguments[1]))', where, text));
async function go(url) {
  await at('POST', '/url', { url });
  // Script errors and refusals by the content policy from here on, for the report of a failed step.
  await run(`window.__problems = [];
    addEventListener('error', (e) => __problems.push(String(e.message)));
    addEventListener('unhandledrejection', (e) => __problems.push(String(e.reason)));
    addEventListener('securitypolicyviolation', (e) => __problems.push('policy: ' + e.violatedDirective + ' ' + e.blockedURI));`);
}
async function shot(name) {
  writeFileSync(join(shots, `${name}.png`), Buffer.from(await at('GET', '/screenshot'), 'base64'));
}

// ---- steps ----

const results = [];
let number = 0;
/** One thing checked. `needs` names steps it cannot do without: after one of those failed it is said not to have run. */
async function step(name, needs, body) {
  const file = `${String(++number).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
  const missing = needs.find((n) => results.find((r) => r.name === n)?.result !== 'passed');
  if (missing) { results.push({ name, result: 'not run', note: `needs "${missing}"` }); return; }
  console.log(`== ${name}`);
  try {
    await body();
    console.log(await run(`const box = (css) => { const e = document.querySelector(css); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), getComputedStyle(e).opacity]; };
      return JSON.stringify({ window: [innerWidth, innerHeight, scrollX, scrollY], visible: document.visibilityState, app: box('#app'), first: box('#app > *'),
        animations: document.getAnimations().map((a) => [a.animationName ?? a.transitionProperty ?? '', a.playState, a.currentTime]).slice(0, 8) });`));
    await shot(file);
    results.push({ name, result: 'passed', note: '' });
  } catch (error) {
    let note = error.message;
    try {
      await shot(`${file}-FAILED`);
      const page = await run('return { at: location.pathname, problems: window.__problems ?? [], text: document.body.innerText.slice(0, 600) }');
      note += ` | at ${page.at} | page errors: ${page.problems.join('; ') || 'none'} | shown: ${page.text.replace(/\s+/g, ' ')}`;
    } catch (more) { note += ` | and no picture: ${more.message}`; }
    console.log(`::error title=Safari (${target}): ${name}::${note}`);
    results.push({ name, result: 'FAILED', note });
  }
}

async function signIn(origin, gomId, chat) {
  await go(`${origin}/sign-in`);
  await type('#gom-id', gomId);
  await type('input[autocomplete="current-password"]', PASSWORD);
  await click('form button[type="submit"]');
  await seen(`[data-chat="${chat}"]`);
}
const openChat = async (chat) => { await click(`[data-chat="${chat}"]`); await seen('textarea[name="message"]'); };
async function write(text) {
  await type('textarea[name="message"]', text);
  await click('form.composer button[type="submit"]');
  await words(text);
  await until('the message leaves "sending"', () => run('return document.querySelector("[data-msg][data-state=sending], [data-msg][data-state=waiting], [data-msg][data-state=failed]") === null'));
}
/** A picture made in the page and given to the gallery field as a chosen file would be: the system's picker cannot be driven. */
async function sendPicture(colour) {
  const made = await run(`const [colour] = arguments;
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });
    const draw = canvas.getContext('2d');
    draw.fillStyle = colour; draw.fillRect(0, 0, 640, 480);
    draw.fillStyle = 'white'; draw.fillRect(160, 120, 320, 240);
    return new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.9)).then((asked) => {
      // Not the toBlob answer: a script run by a driver gets nothing from it in Safari.
      const bytes = Uint8Array.from(atob(canvas.toDataURL('image/jpeg', 0.9).split(',')[1]), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: 'image/jpeg' });
      const files = new DataTransfer();
      files.items.add(new File([blob], 'safari-check.jpg', { type: 'image/jpeg' }));
      const input = document.querySelector('input[name="gallery"]');
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return { toBlob: asked === null ? null : asked.size, sent: blob.size };
    });`, colour);
  console.log(`picture made: ${JSON.stringify(made)}`);
  await seen('[data-tray-item].done');
  await click('form.composer button[type="submit"]');
}
/** The ids of what the server holds now, and a wait for a new one that matches. */
const held = async (who, chat) => new Set((await stored(who, chat)).map((m) => m.id));
const arrived = (who, chat, before, match, what) => until(what, async () => (await stored(who, chat)).find((m) => !before.has(m.id) && match(m)));
/** That message's picture, decoded by this browser: not one of an earlier message. */
const drawn = (id) => until('the picture drawn', () => run('const i = document.querySelector(`[data-msg="${arguments[0]}"] [data-pics] img`); return i !== null && i.complete && i.naturalWidth > 0', id));

async function setUpKeys(chat) {
  await seen('[data-keys="setup"] .recovery span');
  const last = await run('return [...document.querySelectorAll(".recovery span")].map((s) => s.textContent).join("").slice(-4)');
  await click('[data-saved]');
  await type('#last-four', last);
  await click('form[data-confirm] button[type="submit"]');
  await seen(`[data-chat="${chat}"]`);
}

async function checks() {
  await serve(false);
  const { an, binh, chat } = await people();
  console.log(await open());
  try {
  // TEMPORARY probe: what this machine's Safari can draw.
  await go(`${HERE}/sign-in`);
  await sleep(3000);
  console.log('PROBE', await run(`const out = {};
    const c = document.createElement('canvas'); c.width = 64; c.height = 48; const d = c.getContext('2d'); out.context = d !== null;
    if (d) { d.fillStyle = 'red'; d.fillRect(0, 0, 64, 48); out.pixel = [...d.getImageData(1, 1, 1, 1).data]; }
    out.url = c.toDataURL('image/png').slice(0, 40); out.jpeg = c.toDataURL('image/jpeg').length; out.size = [c.width, c.height];
    const mid = document.elementFromPoint(innerWidth / 2, innerHeight / 2); out.mid = mid && mid.tagName + '.' + mid.className;
    const box = (css) => { const e = document.querySelector(css); if (!e) return null; const r = e.getBoundingClientRect(); return [css, r.x, r.y, r.width, r.height]; };
    out.boxes = [box('html'), box('body'), box('.page'), box('#gom-id'), box('form button[type=submit]')];
    return JSON.stringify(out);`));
  console.log('PROBE toBlob', await run(`const c = document.createElement('canvas'); c.width = 64; c.height = 48; c.getContext('2d').fillRect(0, 0, 9, 9);
    return new Promise((done) => c.toBlob((b) => done(String(b && b.size)), 'image/png'));`));
  console.log('PROBE offscreen', await run(`const c = new OffscreenCanvas(64, 48); c.getContext('2d').fillRect(0, 0, 9, 9); return c.convertToBlob().then((b) => b.size, (e) => e.message);`));
  await shot('00-probe-driver');
  if (target === 'macos') spawn('screencapture', ['-x', join(shots, '00-probe-screen.png')], { stdio: 'inherit' });
  else spawn('xcrun', ['simctl', 'io', 'booted', 'screenshot', join(shots, '00-probe-screen.png')], { stdio: 'inherit' });
  await sleep(3000);
  } catch (error) { console.log('PROBE failed', error.message); }
  const first = await at('GET', '/window');
  let second = first;

  await step('Sign in', [], () => signIn(HERE, PEOPLE.an, chat));
  await step('A message arrives live', ['Sign in'], async () => {
    await openChat(chat);
    await run('window.__same = true');
    await say(binh, chat, 'tin den truc tiep');
    await words('tin den truc tiep');
    if (!(await run('return window.__same === true'))) throw new Error('the page was loaded again: not live delivery');
  });
  await step('A message is sent', ['Sign in'], async () => {
    await write('tin gui tu Safari');
    await until('the server has it', async () => (await stored(binh, chat)).some((m) => m.body === 'tin gui tu Safari'));
  });
  await step('A picture is sent and drawn', ['Sign in'], async () => {
    const before = await held(binh, chat);
    await sendPicture('teal');
    const sent = await arrived(binh, chat, before, (m) => m.attachments?.[0]?.kind === 'image', 'the server has it');
    await drawn(sent.id);
  });
  if (target === 'ios') {
    await step('PLT-24: pulling the list down fetches it again in place', ['Sign in'], async () => {
      await go(`${HERE}/`);
      await seen(`[data-chat="${chat}"]`);
      // Kept by the page only while it is not loaded again. The circle and the request show that the pull did it.
      await run(`window.__before = true;
        new MutationObserver(() => { if (document.querySelector('[data-pull]')) window.__circle = true; }).observe(document.body, { childList: true, subtree: true });
        performance.clearResourceTimings();`);
      const box = await run('const r = document.querySelector(".list-pane .items").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 20) }');
      const move = (y, duration) => ({ type: 'pointerMove', duration, x: box.x, y, origin: 'viewport' });
      await at('POST', '/actions', { actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' },
        actions: [move(box.y, 0), { type: 'pointerDown', button: 0 }, move(box.y + 80, 200), move(box.y + 180, 200), move(box.y + 300, 200), { type: 'pointerUp', button: 0 }] }] });
      await until('the list is fetched again', () => run('return performance.getEntriesByType("resource").some((e) => new URL(e.name).pathname === "/api/conversations")'), 20_000);
      await until('the circle goes', () => run('return document.querySelector("[data-pull]") === null'), 20_000);
      if (!(await run('return window.__circle === true'))) throw new Error('no circle followed the pull');
      if (!(await run('return window.__before === true'))) throw new Error('the page was loaded again');
    });
  }

  await serve(true);
  await step('E2E-3: the first person saves a recovery key', ['Sign in'], async () => {
    await go(`${HERE}/`);
    await setUpKeys(chat);
  });
  await step('E2E-3: the second person saves a recovery key', ['E2E-3: the first person saves a recovery key'], async () => {
    second = (await at('POST', '/window/new', { type: 'tab' })).handle;
    await at('POST', '/window', { handle: second });
    await go(`${THERE}/sign-in`);
    await type('#gom-id', PEOPLE.binh);
    await type('input[autocomplete="current-password"]', PASSWORD);
    await click('form button[type="submit"]');
    await setUpKeys(chat);
  });
  const sealed = 'E2E-38: an encrypted message is sent, the server holding no words';
  await step(sealed, ['E2E-3: the second person saves a recovery key'], async () => {
    await at('POST', '/window', { handle: first });
    await go(`${HERE}/`);
    await openChat(chat);
    const before = await held(an, chat);
    await write('tin bi mat tu An');
    await arrived(an, chat, before, (m) => m.sealed && m.body === '', 'the server has a sealed message');
    if ((await stored(an, chat)).some((m) => m.body.includes('tin bi mat'))) throw new Error('the server holds the words');
  });
  await step('The other person reads it and answers, and the answer is read', [sealed], async () => {
    await at('POST', '/window', { handle: second });
    await go(`${THERE}/`);
    await openChat(chat);
    await words('tin bi mat tu An');
    await write('Binh tra loi bi mat');
    await at('POST', '/window', { handle: first });
    await words('Binh tra loi bi mat');
  });
  await step('An encrypted picture is sent and opened by the other person', [sealed], async () => {
    await at('POST', '/window', { handle: first });
    const before = await held(an, chat);
    await sendPicture('maroon');
    const sent = await arrived(an, chat, before, (m) => m.sealed && m.body === '', 'the server has a sealed message');
    await drawn(sent.id);
    await at('POST', '/window', { handle: second });
    await drawn(sent.id);
  });
}

let fatal = null;
try { await checks(); } catch (error) { fatal = error; }
finally {
  if (session !== null) await wd('DELETE', `/session/${session}`).catch(() => undefined);
  driver?.kill();
  server?.kill('SIGTERM');
}

const table = [`### Safari check: ${target}`, '', '| Step | Result | Note |', '| --- | --- | --- |',
  ...results.map((r) => `| ${r.name} | ${r.result} | ${r.note.replace(/\|/g, '/').replace(/\s+/g, ' ')} |`),
  ...(fatal ? ['', `Stopped early: ${fatal.message}`] : [])].join('\n');
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
if (fatal) console.error(fatal);
process.exit(fatal || results.some((r) => r.result !== 'passed') ? 1 : 0);
