// The "no connection" page (offline.html). It is shown at the address that could not load (a conversation opened from a notification,
// say), so "Thử lại" loads that same address again; without this script the button goes home. It also tries by itself: the same steps as
// the desktop app and the Android app (1, 5, 15, then every 60 seconds), and at once when the phone comes back online. A try is a plain
// request that the service worker leaves alone, so the page stays here and the wait keeps growing; only an answer that is not
// "the server is away" reloads the page.
const STEPS = [1, 5, 15, 60];
// What a proxy or the server itself says when Gom's server is not there (Cloudflare says 530 with its tunnel down, 502 with the app down).
const AWAY = [502, 503, 504, 530];

const status = document.querySelector('[data-status]');
const say = (text) => { if (status) status.textContent = text; };
// Cases: no network on this device, or the server does not answer (what the page says without this script).
const network = typeof navigator !== 'undefined' && navigator.onLine === false;
for (const el of document.querySelectorAll('[data-case]')) el.hidden = el.dataset.case !== (network ? 'network' : 'server');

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
  say(`Tự thử lại sau ${left} giây`);
  left--;
  timer = setTimeout(tick, 1000);
}

async function attempt() {
  if (trying) return;
  trying = true;
  say('Đang thử lại…');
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
addEventListener('online', () => location.reload());
schedule();
