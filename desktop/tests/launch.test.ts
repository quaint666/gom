import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createSocketServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The real shell, launched under a virtual display against a stand-in server whose pages report what they see. It proves the
// parts that need Electron itself: the bridge reaching the server's own page and nobody else, the permissions, the navigation lock.
// The picker for sharing the screen is the real window, clicked through Chromium's debugging port. It needs xvfb-run and, the first
// time, a network (Electron fetches its program when it is first started).
const haveXvfb = spawnSync('which', ['xvfb-run']).status === 0;

const PAGE_A = `<!doctype html><meta charset="utf-8"><script>
const post = (k, v) => fetch('/report', { method: 'POST', body: JSON.stringify({ k, v }) });
(async () => {
  const d = window.gomDesktop;
  await post('bridge', { postMessage: typeof d?.postMessage, listen: typeof d?.listen });
  d.listen((m) => post('heard', m));
  d.postMessage(JSON.stringify({ t: 'hello', v: 1 }));
  d.postMessage('not json');
  d.postMessage(JSON.stringify({ t: 'set', level: 'name' }));
  d.postMessage(JSON.stringify({ t: 'notify', c: 'c1', title: '<b>x</b>', body: '<a href="1">y</a>' }));
  await post('geolocation', await new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('granted'), (e) => r('denied:' + e.code))));
  await post('notifications', await Notification.requestPermission());
  // Sharing the screen twice: the test clicks a source in the picker the first time and cancels the second.
  for (const round of ['pick', 'cancel']) {
    await post('displayAsked', round);
    try { const track = (await navigator.mediaDevices.getDisplayMedia({ video: true })).getVideoTracks()[0]; await post('display', 'video:' + track.readyState); track.stop(); } catch (e) { await post('display', e.name); }
  }
  const before = location.href;
  location.href = location.origin.replace('127.0.0.1', '127.0.0.2') + '/third';   // a web address that is not allowed: the system's, not the window's
  await new Promise((r) => setTimeout(r, 1500));
  await post('stayed', location.href === before);
  // No call yet: a second start with --toggle-mute (run by the test) must not press anything. The page waits for the test's word.
  let idleMutes = 0;
  d.listen((m) => { if (JSON.parse(m).do === 'mute') idleMutes++; });
  await post('idleReady', true);
  while ((await (await fetch('/proceed')).text()) !== 'yes') await new Promise((r) => setTimeout(r, 200));
  await post('idleMutes', idleMutes);
  // A call is on: a second start of the program with --toggle-mute (run by the test) must reach this page as the Mute button.
  d.postMessage(JSON.stringify({ t: 'call', s: 'active', name: 'Mai', video: false, muted: false }));
  await post('callOn', true);
  const mute = await new Promise((resolve) => { d.listen((m) => { if (JSON.parse(m).do === 'mute') resolve('mute'); }); setTimeout(() => resolve('none'), 40000); });
  await post('muteAsked', mute);
  await post('done', true);
  location.href = location.origin.replace('127.0.0.1', 'localhost') + '/other';
})();
</script>`;

// Another origin that is allowed to load (a sign-in in front of the server, say): the window shows it, but it must not be heard.
const PAGE_B = `<!doctype html><meta charset="utf-8"><script>
const post = (k, v) => fetch('/report', { method: 'POST', body: JSON.stringify({ k, v }) });
(async () => {
  const d = window.gomDesktop;
  let heard = 0;
  d?.listen(() => { heard++; });
  d?.postMessage(JSON.stringify({ t: 'hello', v: 1 }));
  d?.postMessage(JSON.stringify({ t: 'set', level: 'nothing', closeToTray: false }));
  await new Promise((r) => setTimeout(r, 2000));
  await post('otherOriginHeard', heard);
  await post('otherDone', true);
})();
</script>`;

// If the window ever followed a link to an address that is not allowed, this is the page it would show.
const PAGE_THIRD = `<!doctype html><meta charset="utf-8"><script>fetch('/report', { method: 'POST', body: JSON.stringify({ k: 'thirdLoaded', v: true }) });</script>`;

describe.skipIf(!haveXvfb)('the shell, launched', () => {
  const reports = new Map<string, unknown[]>();
  let server: Server;
  let child: ChildProcess | undefined;
  let userData = '';
  let opened = '';   // what the shell handed to the system (a stand-in xdg-open writes it here)
  let port = 0;
  let proceed = false;   // the test's word to the page that the quiet start has ended
  let quietStatus: number | null = -1;   // how a start with --toggle-mute and no running program ended
  let secondStatus: number | null = -1;   // how the second start ended
  let said = '';   // the end of what the shell and Electron printed, shown when a wait gives up

  // What is known when a wait gives up: every report that did arrive (the page stops at its first step that never answers), and Electron's last words.
  const seen = (): string => `the reports so far: ${JSON.stringify([...reports])}\nElectron's last output:\n${said}`;

  const waitFor = async (key: string, ms: number): Promise<void> => {
    const until = Date.now() + ms;
    while (!reports.has(key)) {
      if (Date.now() > until) throw new Error(`the shell never reported "${key}"; ${seen()}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  };
  const got = (key: string): unknown[] => reports.get(key) ?? [];
  const waitForCount = async (key: string, count: number, ms: number): Promise<void> => {
    const until = Date.now() + ms;
    while (got(key).length < count) {
      if (Date.now() > until) throw new Error(`the shell reported "${key}" ${got(key).length} times, not ${count}; ${seen()}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  };

  /**
   * Runs a script in a picker window (found through the debugging port) until it answers true, and says which window that was.
   * A window already used is skipped: a picker that was just closed can still be listed for a moment. The scripts click after a short
   * delay, so the answer is read before the window closes.
   */
  const inPicker = async (debugPort: number, script: string, used: string[]): Promise<string> => {
    const until = Date.now() + 60_000;
    while (Date.now() < until) {
      const targets = await fetch(`http://127.0.0.1:${debugPort}/json`).then((r) => r.json() as Promise<{ url: string; webSocketDebuggerUrl: string }[]>).catch(() => []);
      const target = targets.find((t) => t.url.endsWith('/picker.html') && !used.includes(t.webSocketDebuggerUrl));
      if (target !== undefined) {
        const socket = new WebSocket(target.webSocketDebuggerUrl);
        const done = await new Promise<boolean>((resolve) => {
          socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: script, returnByValue: true } }));
          socket.onmessage = (message) => { resolve(((JSON.parse(String(message.data)) as { result?: { result?: { value?: unknown } } }).result?.result?.value) === true); };
          socket.onerror = () => resolve(false);
          socket.onclose = () => resolve(false);
        });
        socket.close();
        if (done) return target.webSocketDebuggerUrl;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error(`the picker never showed what the script needed; ${seen()}`);
  };

  beforeAll(async () => {
    const built = spawnSync('node', ['build.mjs'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
    if (built.status !== 0) throw new Error(`the build failed: ${built.stderr}`);
    // The system's way of opening a link is a stand-in that only writes down what it was given, so no browser is ever started.
    const bin = mkdtempSync(join(tmpdir(), 'gom-bin-'));
    opened = join(bin, 'opened.txt');
    writeFileSync(join(bin, 'xdg-open'), '#!/bin/sh\necho "$1" >> "$GOM_OPENED"\n');
    chmodSync(join(bin, 'xdg-open'), 0o755);
    server = createServer((request, response) => {
      if (request.method === 'POST' && request.url === '/report') {
        let body = '';
        request.on('data', (chunk) => { body += String(chunk); });
        request.on('end', () => {
          const { k, v } = JSON.parse(body) as { k: string; v: unknown };
          reports.set(k, [...got(k), v]);
          response.end('ok');
        });
        return;
      }
      if (request.url === '/proceed') { response.end(proceed ? 'yes' : 'no'); return; }
      response.setHeader('content-type', 'text/html');
      response.end(request.url === '/other' ? PAGE_B : request.url === '/third' ? PAGE_THIRD : PAGE_A);
    });
    await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
    port = (server.address() as { port: number }).port;
    userData = mkdtempSync(join(tmpdir(), 'gom-launch-'));
    const debugPort = await new Promise<number>((resolve) => {
      const probe = createSocketServer().listen(0, '127.0.0.1', () => { const free = (probe.address() as { port: number }).port; probe.close(() => resolve(free)); });
    });
    child = spawn('xvfb-run', ['-a', '-s', '-screen 0 1280x800x24', './node_modules/.bin/electron', '.', `--user-data-dir=${userData}`, `--remote-debugging-port=${debugPort}`], {
      cwd: new URL('..', import.meta.url).pathname, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      // The server is one origin (127.0.0.1), the other page the same server by another name (localhost), allowed beside it.
      env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1', PATH: `${join(opened, '..')}:${process.env['PATH'] ?? ''}`, GOM_OPENED: opened, GOM_SERVER: `http://127.0.0.1:${port}`, GOM_ALSO_ALLOW: `http://localhost:${port}`, GOM_LANGUAGE: 'en', XDG_SESSION_TYPE: 'x11', WAYLAND_DISPLAY: '' },
    });
    // Read as it comes, or a full pipe would stop the shell; only the end is kept.
    for (const out of [child.stdout, child.stderr]) out?.on('data', (chunk) => { said = (said + String(chunk)).slice(-4000); });
    // The person's part: click the first source the picker shows, then cancel the next time it is shown.
    const press = (selector: string): string => `(() => { const b = document.querySelector('${selector}'); if (b === null) return false; setTimeout(() => b.click(), 50); return true; })()`;
    const clicks = (async () => {
      await waitForCount('displayAsked', 1, 150_000);
      const first = await inPicker(debugPort, press('[data-source]'), []);
      await waitForCount('displayAsked', 2, 60_000);
      await inPicker(debugPort, press('[data-cancel]'), [first]);
    })();
    // The person's other part: a key bound to `gom-desktop --toggle-mute` starts the program a second time, which hands over and ends.
    const toggled = (async () => {
      const start = (data: string): ReturnType<typeof spawnSync> => spawnSync('xvfb-run', ['-a', './node_modules/.bin/electron', '.', `--user-data-dir=${data}`, '--toggle-mute'], {
        cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8', timeout: 60_000, env: { ...process.env, GOM_LANGUAGE: 'en' },
      });
      await waitFor('idleReady', 150_000);
      start(userData);   // a call is not on: nothing to press
      proceed = true;
      await waitFor('callOn', 150_000);
      secondStatus = start(userData).status;
      // No program is running under this other folder: the start has nothing to mute and ends at once, with no window.
      const lone = mkdtempSync(join(tmpdir(), 'gom-lone-'));
      quietStatus = start(lone).status;
      rmSync(lone, { recursive: true, force: true });
    })();
    await Promise.all([waitFor('otherDone', 150_000), clicks, toggled]);
  }, 200_000);

  afterAll(() => {
    if (child?.pid !== undefined) { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ } }
    child?.stdout?.destroy();
    child?.stderr?.destroy();
    server?.close();
    if (userData !== '') rmSync(userData, { recursive: true, force: true });
    if (opened !== '') rmSync(join(opened, '..'), { recursive: true, force: true });
  });

  it('PLT-12: gives the server\'s own page the bridge, and answers its hello with the app\'s version and choices', () => {
    expect(got('bridge')).toEqual([{ postMessage: 'function', listen: 'function' }]);
    const heard = got('heard').map((m) => JSON.parse(m as string) as Record<string, unknown>);
    expect(heard[0]).toEqual({ t: 'hello', v: 2, app: '0.0.0', notifications: true, level: 'words', closeToTray: true, startAtLogin: false });
  });

  it('PLT-12: keeps a choice the page changes, answers it, and ignores a message it cannot read', () => {
    const heard = got('heard').map((m) => JSON.parse(m as string) as Record<string, unknown>).filter((m) => m['t'] !== 'call');
    expect(heard).toHaveLength(2);   // the hello and the change: not json, and the notification, are not answered
    expect(heard[1]).toEqual({ t: 'settings', notifications: true, level: 'name', closeToTray: true, startAtLogin: false });
    const file = JSON.parse(readFileSync(join(userData, 'config.json'), 'utf8')) as Record<string, unknown>;
    expect(file['level']).toBe('name');
    expect(file['server']).toBeNull();   // GOM_SERVER is for this run only: it is never written
  });

  it('PLT-13: writes a log that holds none of a message notification\'s words or names', () => {
    const log = readFileSync(join(userData, 'logs', 'gom.log'), 'utf8');
    expect(log).toContain(' start version=');   // it is the log, and it was written
    expect(log).not.toContain('<b>x</b>');
    expect(log).not.toContain('y</a>');
    expect(readdirSync(join(userData, 'logs'))).toEqual(['gom.log']);   // Chromium writes none of its own: it would hold addresses
  });

  it('PLT-11: answers permissions only for what Gom uses: no location, and notifications yes', () => {
    expect(got('geolocation')).toEqual(['denied:1']);
    expect(got('notifications')).toEqual(['granted']);
  });

  it('PLT-22: shares the screen the person clicks in its picker, and nothing when they cancel it', () => {
    expect(got('display')).toEqual(['video:live', 'AbortError']);   // the page takes any rejection as "nothing shared"
  });

  it('PLT-11: neither hears nor speaks to another origin that is allowed to load: the window shows it, but it has no say', () => {
    expect(got('otherOriginHeard')).toEqual([0]);
    const file = JSON.parse(readFileSync(join(userData, 'config.json'), 'utf8')) as Record<string, unknown>;
    expect(file['level']).toBe('name');            // what the server's page chose; the other origin's "nothing" was not taken
    expect(file['closeToTray']).toBe(true);
  });

  it('PLT-22: turns a second start with --toggle-mute into the Mute button on the page, and the second start ends by itself', () => {
    expect(got('muteAsked')).toEqual(['mute']);
    expect(secondStatus).toBe(0);
  });

  it('PLT-22: presses nothing when no call is on, and a start with --toggle-mute that finds no running program ends at once', () => {
    expect(got('idleMutes')).toEqual([0]);
    expect(quietStatus).toBe(0);
  });

  it('PLT-11: keeps the window on the server\'s pages: a web address that is not allowed goes to the system, and the window stays', () => {
    expect(got('stayed')).toEqual([true]);
    expect(got('thirdLoaded')).toEqual([]);
    expect(existsSync(opened) ? readFileSync(opened, 'utf8').trim().split('\n') : []).toEqual([`http://127.0.0.2:${port}/third`]);
  });
});
