import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeQR } from 'qr';
import type { Encryption } from '../Scripts/keys-gate.js';
import * as flow from '../Scripts/keys/flow.js';
import { fromBase64 } from '../Scripts/keys/crypto.js';
import { linkCode } from '../Scripts/link/code.js';
import * as link from '../Scripts/link/index.js';
import { newLinkKeys } from '../Scripts/link/seal.js';
import { mountSettings, type SettingsNav } from '../Scripts/pages/settings.js';
import { say } from '../Scripts/say.js';
import { fail, fakeApi, flush, ok } from './helpers.js';
import { server, set, user } from './keys-fake.js';

const REQUEST = '11111111-2222-4333-8444-555555555555';
const me = { id: user, gomId: 'mom', displayName: 'Mẹ', isOwner: false, readReceipts: true };

/** A code's squares as a camera frame would hold them: 4 pixels to a square. */
function frame(text: string) {
  const cells = encodeQR(text, 'raw', { ecc: 'medium', border: 4 });
  const side = cells.length * 4;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) if (cells[Math.floor(y / 4)]![Math.floor(x / 4)]) data.fill(0, (y * side + x) * 4, (y * side + x) * 4 + 3);
  return { width: side, height: side, data };
}

/** A camera that sees whatever `look` was last given. */
function camera(refuse = false) {
  const stop = vi.fn();
  let seen = frame('nothing yet');
  const getUserMedia = vi.fn(async () => { if (refuse) throw new DOMException('no', 'NotAllowedError'); return { getTracks: () => [{ stop }] } as unknown as MediaStream; });
  vi.stubGlobal('navigator', { ...navigator, language: 'vi', mediaDevices: { getUserMedia } });
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockImplementation(() => seen.width);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockImplementation(() => seen.height);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => undefined);
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { configurable: true, set: () => undefined, get: () => null });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({ drawImage: () => undefined, getImageData: () => seen })) as never);
  return { stop, getUserMedia, look: (text: string) => { seen = frame(text); } };
}

async function page(over: Record<string, unknown> = {}, encryptionOver: Partial<Encryption> = {}) {
  // Only a phone or tablet scans (E2E-120): one whose pointer is a finger.
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)', addEventListener: () => undefined, removeEventListener: () => undefined }));
  const s = server();
  const { first } = await set(s);
  const keys = await newLinkKeys();
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const linkDevice = vi.fn(async () => ok({ device: 'Firefox on Linux' }));
  const answerLink = vi.fn(async (_id: string, _sealed: string) => ok(undefined));
  const api = fakeApi({ ...s.api, linkDevice, answerLink, me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok([])), blocks: vi.fn(async () => ok([])), pushState: vi.fn(async () => fail('unknown', 404)), ...over } as unknown as Parameters<typeof fakeApi>[0]);
  const n: SettingsNav = { path: () => '/settings/encryption', push: () => undefined, replace: () => undefined, onPop: () => undefined };
  const encryption: Encryption = { store: first.store, load: () => Promise.resolve(flow), replace: () => Promise.reject(new Error('unused')), loadLink: () => Promise.resolve(link), inApp: false, open: () => undefined, ...encryptionOver };
  mountSettings(root, api, vi.fn(), undefined, undefined, n, undefined, false, undefined, encryption);
  await flush();
  await vi.waitFor(() => expect(root.querySelector('[data-scan]')).not.toBeNull());
  const identity = first.kept.get(user)!.identity;
  return { root, s, keys, identity, linkDevice, answerLink, first };
}

const q = (root: HTMLElement, selector: string) => root.querySelector<HTMLElement>(selector)!;
const says = (root: HTMLElement, text: string) => vi.waitFor(() => expect(root.textContent).toContain(text), { timeout: 3000 });
const shown = (root: HTMLElement, selector: string) => vi.waitFor(() => expect(root.querySelector(selector)).not.toBeNull(), { timeout: 3000 });

async function scanned(t: Awaited<ReturnType<typeof page>>, c: ReturnType<typeof camera>) {
  q(t.root, '[data-scan]').click();
  await vi.waitFor(() => expect(c.getUserMedia).toHaveBeenCalled());
  c.look(linkCode(REQUEST, t.keys.publicKey));
  await shown(t.root, '[data-send-keys]');
}

afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('linking a device from Settings', () => {
  it('E2E-21: opening Settings turns no camera on; only the button does', async () => {
    const c = camera();
    await page();
    expect(c.getUserMedia).not.toHaveBeenCalled();
  });

  it('E2E-21: a scanned code shows the device\'s name and a warning, the camera goes off, and nothing is sent yet', async () => {
    const c = camera();
    const t = await page();
    await scanned(t, c);
    expect(t.root.textContent).toContain(say.link.confirmTitle('Firefox on Linux'));
    expect(t.root.textContent).toContain(say.link.warning);
    expect(c.stop).toHaveBeenCalled();
    expect(t.answerLink).not.toHaveBeenCalled();
  });

  it('E2E-9, E2E-22: confirming sends the keys sealed to the key in the code, which opens them', async () => {
    const c = camera();
    const t = await page();
    await scanned(t, c);
    q(t.root, '[data-send-keys]').click();
    await says(t.root, say.link.sent('Firefox on Linux'));
    const [id, sealed] = t.answerLink.mock.calls[0]!;
    expect(id).toBe(REQUEST);
    // As plain numbers: what the page opens and what the store copied are arrays from two realms here.
    const opened = (await t.keys.open(user, REQUEST, fromBase64(sealed)))!;
    expect([[...opened.accountSecret], [...opened.backupKey]]).toEqual([[...t.identity.accountSecret], [...t.identity.backupKey]]);
  });

  it('E2E-21: cancelling sends nothing', async () => {
    const c = camera();
    const t = await page();
    await scanned(t, c);
    q(t.root, '[data-scan-cancel]').click();
    await shown(t.root, '[data-scan]');
    expect(t.answerLink).not.toHaveBeenCalled();
  });

  it('E2E-21: cancelling while the camera looks turns it off', async () => {
    const c = camera();
    const t = await page();
    q(t.root, '[data-scan]').click();
    await shown(t.root, 'video');
    await vi.waitFor(() => expect(c.getUserMedia).toHaveBeenCalled());
    await flush();
    q(t.root, '[data-scan-cancel]').click();
    await vi.waitFor(() => expect(c.stop).toHaveBeenCalled());
  });

  // no requirement: a code of something else is not an answer
  it('passes over a code that is not a linking code', async () => {
    const c = camera();
    const t = await page();
    q(t.root, '[data-scan]').click();
    await vi.waitFor(() => expect(c.getUserMedia).toHaveBeenCalled());
    c.look('https://example.com/');
    await new Promise((r) => setTimeout(r, link.FRAME_MS * 3));
    expect(t.linkDevice).not.toHaveBeenCalled();
    expect(t.root.querySelector('video')).not.toBeNull();
  });

  it('E2E-20: a code that has run out is said, and nothing is asked', async () => {
    const c = camera();
    const t = await page({ linkDevice: vi.fn(async () => fail('link_gone', 404)) });
    q(t.root, '[data-scan]').click();
    await vi.waitFor(() => expect(c.getUserMedia).toHaveBeenCalled());
    c.look(linkCode(REQUEST, t.keys.publicKey));
    await says(t.root, say.errors.linkGone);
    expect(t.root.querySelector('[data-send-keys]')).toBeNull();
  });

  it('E2E-29: with no camera, or it refused, the new recovery key is offered as the way', async () => {
    camera(true);
    const t = await page();
    q(t.root, '[data-scan]').click();
    await says(t.root, say.link.noCamera);
  });

  it('E2E-30: an app too old to give the camera is told to update, and no camera is asked for', async () => {
    const c = camera();
    const t = await page({}, { inApp: true, canScan: () => false });
    q(t.root, '[data-scan]').click();
    await says(t.root, say.link.update);
    expect(c.getUserMedia).not.toHaveBeenCalled();
  });

  it('E2E-9: a device whose keys were replaced meanwhile sends nothing', async () => {
    const c = camera();
    const t = await page();
    await scanned(t, c);
    t.s.tamper(btoa('x'.repeat(32)));
    q(t.root, '[data-send-keys]').click();
    await says(t.root, say.keys.noneOnDevice);
    expect(t.answerLink).not.toHaveBeenCalled();
  });
});
