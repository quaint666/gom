// The "no connection" page (offline.html). It is shown at the address that could not load (a conversation opened from a notification,
// say), so "Try again" loads that same address again; without this script the button goes home. It also tries by itself: the same steps as
// the desktop app and the Android app (1, 5, 15, then every 60 seconds), and at once when the phone comes back online. A try is a plain
// request for this address (not a page load, so the service worker leaves it alone), so the page stays here and the wait keeps growing;
// only an answer that is not "the server is away" reloads the page.
const STEPS = [1, 5, 15, 60];
// What a proxy or the server itself says when Gom's server is not there (Cloudflare says 530 with its tunnel down, 502 with the app down).
const AWAY = [502, 503, 504, 530];

// The words in each language. English is also what offline.html says by itself (a test keeps them the same).
const WORDS = {
  en: {
    title: 'Gom: no connection', networkTitle: 'No connection', serverTitle: 'Gom is taking a short rest',
    networkLead: 'Gom needs a network to open your messages. Check your connection and try again.',
    serverLead: 'The server is not answering. It may be down for maintenance.',
    retry: 'Try again', other: 'Tiếng Việt', waiting: (n) => `Trying again in ${n} s`, trying: 'Trying again…',
  },
  vi: {
    title: 'Gom: mất kết nối', networkTitle: 'Chưa có mạng', serverTitle: 'Gom đang nghỉ một chút',
    networkLead: 'Gom cần mạng để mở tin nhắn. Kiểm tra kết nối rồi thử lại.',
    serverLead: 'Máy chủ chưa trả lời, có thể đang bảo trì.',
    retry: 'Thử lại', other: 'English', waiting: (n) => `Tự thử lại sau ${n} giây`, trying: 'Đang thử lại…',
  },
};

// The language is the pages' own choice (`Scripts/say.ts`, the same storage key): the one remembered on this device, else English for an
// English browser and Vietnamese for any other. A test keeps the two the same.
const KEY = 'gom-language';
function chosen() {
  try { const s = localStorage.getItem(KEY); if (s === 'vi' || s === 'en') return s; } catch { /* storage off */ }
  return typeof navigator !== 'undefined' && String(navigator.language).toLowerCase().startsWith('en') ? 'en' : 'vi';
}
let language = chosen();

const status = document.querySelector('[data-status]');
let text = ''; // what the status line says now, as a function of the language
const showStatus = () => { if (status) status.textContent = text === 'trying' ? WORDS[language].trying : text === '' ? '' : WORDS[language].waiting(left); };

// Cases: no network on this device, or the server does not answer (what the page says without this script).
const network = typeof navigator !== 'undefined' && navigator.onLine === false;

// Why the service worker gave this page (a status, a failed request, no answer): said in the console, and kept on the page, so "it showed
// for a second" can be answered.
if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (typeof event.data?.why !== 'string' || event.data.why === '') return;
    document.documentElement.dataset.why = event.data.why;
    console.info('Gom: this page was shown because', event.data.why);
  });
  navigator.serviceWorker.controller.postMessage('why');
}
for (const el of document.querySelectorAll('[data-case]')) el.hidden = el.dataset.case !== (network ? 'network' : 'server');

function apply() {
  const w = WORDS[language];
  document.documentElement.lang = language;
  document.title = w.title;
  for (const el of document.querySelectorAll('[data-k]')) el.textContent = w[el.dataset.k];
  showStatus();
}

let step = 0;
let timer = null;
let left = 0;
let trying = false;

function schedule() {
  clearTimeout(timer);
  left = STEPS[Math.min(step, STEPS.length - 1)];
  step++;
  tick();
}

function tick() {
  if (left <= 0) { void attempt(); return; }
  text = 'waiting';
  showStatus();
  left--;
  timer = setTimeout(tick, 1000);
}

async function attempt() {
  if (trying) return;
  trying = true;
  text = 'trying';
  showStatus();
  let back = false;
  try {
    const answer = await fetch(location.href, { cache: 'no-store' });
    back = !AWAY.includes(answer.status);
    void answer.body?.cancel();
  } catch { /* still away */ }
  trying = false;
  if (back) location.reload();
  else schedule();
}

document.querySelector('[data-retry]')?.addEventListener('click', (e) => { e.preventDefault(); location.reload(); });
// The other language: remembered for the pages too (the same key), and shown now.
document.querySelector('[data-language]')?.addEventListener('click', () => {
  language = language === 'en' ? 'vi' : 'en';
  try { localStorage.setItem(KEY, language); } catch { /* not remembered: this page still changes */ }
  apply();
});
addEventListener('online', () => location.reload());
apply();
schedule();
