import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { watchOverlays } from '../Scripts/overlay.js';

const tick = () => new Promise<void>((r) => setTimeout(r, 20));

describe('Back closes what is on top', () => {
  let stop: () => void;
  let dialog: HTMLDialogElement;
  const open = async (d: HTMLDialogElement) => { d.setAttribute('open', ''); await tick(); };
  const closeIt = async (d: HTMLDialogElement) => { d.removeAttribute('open'); await tick(); };

  beforeEach(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    history.pushState(null, '', '/c/1');   // a fresh entry: it drops the forward ones an earlier test left, so the length counts from here
    stop = watchOverlays();
    dialog = document.createElement('dialog');
    dialog.addEventListener('close', () => dialog.removeAttribute('open'));
    document.body.append(dialog);
    await tick();
  });
  afterEach(() => stop());

  it('UX-9: makes an open dialog an entry of the history, and Back shuts it and stays on the page', async () => {
    const before = history.length;
    const seen: string[] = [];
    addEventListener('popstate', () => seen.push('page'));
    await open(dialog);
    expect(history.length).toBe(before + 1);
    history.back(); await tick();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(seen).toEqual([]);   // the page never heard of it
    expect(location.pathname).toBe('/c/1');
  });

  it('UX-9: takes the entry away when the dialog is closed any other way', async () => {
    await open(dialog);
    const entry = history.length;
    await closeIt(dialog);
    await tick();
    expect(history.state).toBeNull();   // back on the entry before
    expect(history.length).toBe(entry);   // (forward entries stay, the length does not drop)
  });

  it('UX-9: closes a menu with Escape when Back is pressed, and the top one first', async () => {
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    let escaped = 0;
    menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { escaped++; menu.remove(); } });
    document.body.append(menu); await tick();
    await open(dialog);
    history.back(); await tick();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(escaped).toBe(0);
    history.back(); await tick();
    expect(escaped).toBe(1);
    expect(document.body.contains(menu)).toBe(false);
  });

  it('UX-9: makes the emoji and sticker panel an entry too: Back closes the panel (it hears Escape) and the chat stays', async () => {
    const panel = document.createElement('div');
    panel.setAttribute('data-picker', '');
    let escaped = 0;
    panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { escaped++; panel.remove(); } });
    const seen: string[] = [];
    const heard = () => seen.push('page');
    addEventListener('popstate', heard);
    document.body.append(panel); await tick();
    expect(history.state).toEqual({ gomOverlay: expect.any(Number) });   // it is the entry we are on
    history.back(); await tick();
    removeEventListener('popstate', heard);
    expect(escaped).toBe(1);
    expect(document.body.contains(panel)).toBe(false);
    expect(seen).toEqual([]);   // the chat never heard of it
    expect(location.pathname).toBe('/c/1');
  });

  it('UX-9: takes the panel\'s entry away when it is closed by its own button', async () => {
    const panel = document.createElement('div');
    panel.setAttribute('data-picker', '');
    document.body.append(panel); await tick();
    panel.remove(); await tick();
    expect(history.state).toBeNull();
  });

  it('UX-9: leaves a dialog that closes itself on a pop to do so, and the page hears it', async () => {
    dialog.setAttribute('data-own-pop', '');
    let heard = 0;
    const own = () => { heard++; dialog.removeAttribute('open'); };
    addEventListener('popstate', own);
    await open(dialog);
    history.back(); await tick();
    removeEventListener('popstate', own);
    expect(heard).toBe(1);
  });

  it('UX-9: steps over an entry a page left behind', async () => {
    await open(dialog);
    history.pushState(null, '', '/');   // the page moved on while the dialog was open
    await closeIt(dialog); await tick();
    history.back(); await tick(); await tick();
    expect(location.pathname).toBe('/c/1');   // not stuck on the dialog's entry
    expect(history.state).toBeNull();
  });
});
