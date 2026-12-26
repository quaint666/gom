import { beforeEach, describe, expect, it, vi } from 'vitest';
import { showUpdateBar, versionOf, watchForUpdate, type Probe, type UpdateDeps } from '../Scripts/update.js';
import { flush } from './helpers.js';

let clock: number;
let answers: Array<Probe | null | 'wait'>;
let released: Array<(p: Probe | null) => void>;
let tick: () => void;
let shown: () => void;
let hidden: () => void;
let announce: ReturnType<typeof vi.fn>;
let reload: ReturnType<typeof vi.fn>;
let probe: ReturnType<typeof vi.fn>;
let visible: boolean;
let busy: boolean;
let reloadedAt: number | null;

function start(own: string | null = 'aaa'): ReturnType<typeof watchForUpdate> {
  const deps: UpdateDeps = {
    probe: probe as never,
    now: () => clock,
    every: (fn) => { tick = fn; },
    onShown: (fn) => { shown = fn; },
    onHidden: (fn) => { hidden = fn; },
    visible: () => visible,
    busy: () => busy,
    announce: announce as never,
    reload: reload as never,
    reloadedAt: { get: () => reloadedAt, set: (at) => { reloadedAt = at; } },
    own,
  };
  return watchForUpdate(deps);
}
const hide = () => { visible = false; hidden(); };
const show = () => { visible = true; shown(); };

const said = (etag: string | null, status = 200): Probe => ({ status, etag });

beforeEach(() => {
  clock = 0;
  answers = [];
  released = [];
  announce = vi.fn();
  reload = vi.fn();
  visible = true;
  busy = false;
  reloadedAt = null;
  probe = vi.fn(() => {
    const next = answers.shift();
    if (next === 'wait') return new Promise((resolve) => released.push(resolve));
    return Promise.resolve(next ?? null);
  });
});

describe('noticing a new version', () => {
  it('PLT-6: asks once at the start, and takes the first answer as the version it is running', async () => {
    answers = [said('"a"')];
    start();
    await flush();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(announce).not.toHaveBeenCalled();
  });

  it('PLT-6: says nothing while the answer stays the same', async () => {
    answers = [said('"a"'), said('"a"'), said('"a"')];
    start();
    await flush();
    tick(); await flush();
    tick(); await flush();
    expect(probe).toHaveBeenCalledTimes(3);
    expect(announce).not.toHaveBeenCalled();
  });

  it('PLT-6: says so when the ETag has changed, and then stops asking', async () => {
    answers = [said('"a"'), said('"b"'), said('"c"')];
    start();
    await flush();
    tick(); await flush();
    expect(announce).toHaveBeenCalledTimes(1);
    tick(); await flush();
    clock += 10 * 60_000; shown(); await flush();
    expect(probe).toHaveBeenCalledTimes(2);
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('PLT-6: says so when the script is no longer there', async () => {
    answers = [said('"a"'), { status: 404, etag: null }];
    start();
    await flush();
    tick(); await flush();
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('PLT-6: says nothing when it cannot ask or the server errs, and tries again later', async () => {
    answers = [said('"a"'), null, said('"error-page"', 500), said('"a"'), said('"b"')];
    start();
    await flush();
    tick(); await flush();   // no answer (offline)
    tick(); await flush();   // a server error
    tick(); await flush();   // the same again
    expect(announce).not.toHaveBeenCalled();
    tick(); await flush();
    expect(announce).toHaveBeenCalledTimes(1);
  });

  // no requirement: a helper whose result other tests check
  it('cannot tell anything when the first answer has no ETag, and says nothing', async () => {
    answers = [said(null), said('"b"'), said('"c"')];
    start();
    await flush();
    tick(); await flush();
    tick(); await flush();
    expect(announce).not.toHaveBeenCalled();
  });

  // no requirement: a helper whose result other tests check
  it('does not ask while a question is still waiting for its answer', async () => {
    answers = ['wait'];
    start();
    tick(); tick(); shown();
    expect(probe).toHaveBeenCalledTimes(1);
    released[0]!(said('"a"'));
    await flush();
  });

  it('PLT-6: asks again when the tab is shown, but not within a minute of the last question', async () => {
    answers = [said('"a"'), said('"a"'), said('"a"')];
    start();
    await flush();
    clock += 30_000; shown(); await flush();
    expect(probe).toHaveBeenCalledTimes(1);
    clock += 30_000; shown(); await flush();
    expect(probe).toHaveBeenCalledTimes(2);
    shown(); await flush();   // right after: too soon
    expect(probe).toHaveBeenCalledTimes(2);
  });
});

describe('asked by a pull of the list', () => {
  it('PLT-24: says whether a newer version exists, asking the server now', async () => {
    answers = [said('"a"'), said('"a"'), said('"b"')];
    const watcher = start();
    await flush();
    expect(await watcher.newer()).toBe(false);
    expect(await watcher.newer()).toBe(true);
  });

  it('PLT-24: waits for a question already on its way instead of answering without it', async () => {
    answers = [said('"a"'), 'wait'];
    const watcher = start();
    await flush();
    tick();
    const asked = watcher.newer();
    released[0]!(said('"b"'));
    expect(await asked).toBe(true);
  });
});

describe('hearing the version over the live connection', () => {
  it('PLT-6: knows at once when the server hands out another version, and says so on a tab in view', async () => {
    answers = [said('"a"')];
    const w = start('aaa');
    await flush();
    w.heard('aaa');
    expect(announce).not.toHaveBeenCalled();
    w.heard('bbb');
    expect(announce).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    tick(); await flush();
    expect(probe).toHaveBeenCalledTimes(1);   // knowing already, it stops asking
  });

  it('PLT-6: cannot compare without a version of its own (plain names), and leaves it to the probe', async () => {
    answers = [said('"a"')];
    const w = start(null);
    await flush();
    w.heard('bbb');
    expect(announce).not.toHaveBeenCalled();
  });
});

describe('moving to the new version', () => {
  it('PLT-6: reloads once the tab is hidden', async () => {
    answers = [said('"a"')];
    const w = start();
    await flush();
    w.heard('bbb');
    hide();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadedAt).toBe(clock);
  });

  it('PLT-6: reloads at once when it finds out while the tab is hidden', async () => {
    answers = [said('"a"'), said('"b"')];
    start();
    await flush();
    visible = false;
    tick(); await flush();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(announce).not.toHaveBeenCalled();
  });

  it('PLT-6: reloads as the tab is shown again, when it could not while hidden', async () => {
    answers = [said('"a"')];
    const w = start();
    await flush();
    w.heard('bbb');
    busy = true;
    hide();
    expect(reload).not.toHaveBeenCalled();
    busy = false;
    show();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('UX-7: never reloads while something would be lost, and brings the bar back each time the tab is shown', async () => {
    answers = [said('"a"')];
    const w = start();
    await flush();
    busy = true;
    w.heard('bbb');
    hide(); show(); hide(); show();
    expect(reload).not.toHaveBeenCalled();
    expect(announce).toHaveBeenCalledTimes(3);
  });

  it('PLT-6: does not reload by itself twice within a few minutes: the bar asks instead of a loop', async () => {
    answers = [said('"a"')];
    reloadedAt = -60_000;   // this tab reloaded by itself a minute ago
    const w = start();
    await flush();
    w.heard('bbb');
    hide();
    expect(reload).not.toHaveBeenCalled();
    show();
    expect(announce).toHaveBeenCalledTimes(2);
    clock += 5 * 60_000;
    hide();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('PLT-6, UX-8: when the server refuses the page as too old, shows the bar with no "later", also over the gentle one', async () => {
    answers = [said('"a"')];
    const w = start();
    await flush();
    w.heard('bbb');
    expect(announce).toHaveBeenLastCalledWith(false);
    w.tooOld();
    expect(announce).toHaveBeenLastCalledWith(true);
    show();
    busy = true; hide(); show();
    expect(announce).toHaveBeenLastCalledWith(true);
  });

  it('UX-8: reloads a page refused as too old once it is hidden, like any other', async () => {
    answers = [said('"a"')];
    const w = start();
    await flush();
    busy = true;
    w.tooOld();
    expect(announce).toHaveBeenCalledWith(true);
    busy = false;
    hide();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  // no requirement: a helper whose result other tests check
  it('reads the version from the script name', () => {
    expect(versionOf('/js/main.bf066b7453.js')).toBe('bf066b7453');
    expect(versionOf('/js/main.js')).toBeNull();
  });
});

describe('the bar', () => {
  it('PLT-6: offers to reload, and does not reload by itself', () => {
    const host = document.createElement('div');
    const reload = vi.fn();
    showUpdateBar(host, reload);
    expect(host.querySelector('[data-update]')!.getAttribute('role')).toBe('status');
    expect(host.textContent).toContain('Có bản mới');
    expect(host.textContent).toContain('Gom tự tải lại khi bạn chuyển sang việc khác.');
    expect(reload).not.toHaveBeenCalled();
    host.querySelector<HTMLButtonElement>('[data-update-reload]')!.click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('UX-8: offers no "later" when the page must reload, and says so as an alert', () => {
    const host = document.createElement('div');
    showUpdateBar(host, vi.fn(), true);
    expect(host.querySelector('[data-update]')!.getAttribute('role')).toBe('alert');
    expect(host.textContent).toContain('Gom vừa được cập nhật.');
    expect(host.querySelector('[data-update-later]')).toBeNull();
  });

  it('PLT-6: goes away on "later" without reloading', () => {
    const host = document.createElement('div');
    const reload = vi.fn();
    showUpdateBar(host, reload);
    host.querySelector<HTMLButtonElement>('[data-update-later]')!.click();
    expect(host.querySelector('[data-update]')).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });
});
