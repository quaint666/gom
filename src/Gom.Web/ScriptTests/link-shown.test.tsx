import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeQR } from 'qr';
import type { Api } from '../Scripts/api.js';
import { gateChats, type Encryption } from '../Scripts/keys-gate.js';
import * as flow from '../Scripts/keys/flow.js';
import { fromBase64, toBase64, type Bytes } from '../Scripts/keys/crypto.js';
import { LINK_POLL_MS, parseShownCode, shownCode } from '../Scripts/link/code.js';
import * as link from '../Scripts/link/index.js';
import { stamp as pageStamp } from '../Scripts/link/stamp.js';
import { newLinkKeys, sealKeys } from '../Scripts/link/seal.js';
import { mountSettings, type SettingsNav } from '../Scripts/pages/settings.js';
import { say } from '../Scripts/say.js';
import { fail, fakeApi, flush, ok } from './helpers.js';
import { browser, server, set, user } from './keys-fake.js';

const REQUEST = '11111111-2222-4333-8444-555555555555';
const me = { id: user, gomId: 'mom', displayName: 'Mẹ', isOwner: false, standing: 'member' as const, readReceipts: true };
const SECRET = new Uint8Array(32).fill(7) as Bytes;

/** What the pages take for a phone: a finger is its pointer. */
const device = (kind: 'computer' | 'phone') => vi.stubGlobal('matchMedia', (q: string) => ({ matches: kind === 'phone' && q === '(pointer: coarse)', addEventListener: () => undefined, removeEventListener: () => undefined }));

/** The stamp as the design words it, made here on its own: HMAC-SHA256 over a label, the person, the request and the parts. */
async function stamp(secret: Uint8Array, label: string, person: string, request: string, ...parts: Uint8Array[]): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', secret.slice(), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const whole = [...new TextEncoder().encode(`${label}\n${person}\n${request}\n`), ...parts.flatMap((p) => [...p])];
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new Uint8Array(whole)));
}
const joined = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]));

/** The server's side of one request, as far as the pages lean on it. */
function relay() {
  let ask: string | null = null;
  let sealed: string | null = null;
  let gone = false;
  const calls = {
    openLink: vi.fn(async () => ok({ id: REQUEST, seconds: 120 })),
    askLink: vi.fn(async (_id: string, sent: string) => { if (gone || ask !== null) return fail('link_gone', 404); ask = sent; return ok(undefined); }),
    askedLink: vi.fn(async (_id: string) => (gone ? fail('link_gone', 404) : ok({ ask, device: ask === null ? null : 'Gom on Android' }))),
    answerLink: vi.fn(async (_id: string, sent: string) => { if (gone) return fail('link_gone', 404); sealed = sent; return ok(undefined); }),
    takeLink: vi.fn(async (_id: string) => { if (gone) return fail('link_gone', 404); const found = sealed; sealed = null; return ok({ sealed: found }); }),
  };
  return {
    calls,
    asks: (value: Uint8Array) => { ask = toBase64(value); },
    answers: (value: Uint8Array) => { sealed = toBase64(value); },
    get asked() { return ask === null ? null : fromBase64(ask); },
    gone() { gone = true; },
  };
}

function camera(refuse = false) {
  const frame = (text: string) => {
    const cells = encodeQR(text, 'raw', { ecc: 'medium', border: 4 });
    const side = cells.length * 4;
    const data = new Uint8ClampedArray(side * side * 4).fill(255);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) if (cells[Math.floor(y / 4)]![Math.floor(x / 4)]) data.fill(0, (y * side + x) * 4, (y * side + x) * 4 + 3);
    return { width: side, height: side, data };
  };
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

const q = (root: HTMLElement, selector: string) => root.querySelector<HTMLElement>(selector)!;
const says = (root: HTMLElement, text: string) => vi.waitFor(() => expect(root.textContent).toContain(text), { timeout: 3000 });
const shown = (root: HTMLElement, selector: string) => vi.waitFor(() => expect(root.querySelector(selector)).not.toBeNull(), { timeout: 3000 });
const click = async (root: HTMLElement, selector: string) => { await shown(root, selector); q(root, selector).click(); };

function encryptionFor(store: Encryption['store'], over: Partial<Encryption> = {}): Encryption {
  return { store, load: () => Promise.resolve(flow), replace: () => Promise.reject(new Error('unused')), loadLink: () => Promise.resolve(link), inApp: false, open: vi.fn(), ...over };
}

function container(): HTMLElement {
  const root = document.createElement('div');
  document.body.append(root);
  return root;
}

async function settings(api: Api, encryption: Encryption) {
  const root = container();
  const n: SettingsNav = { path: () => '/settings/encryption', push: () => undefined, replace: () => undefined, onPop: () => undefined };
  mountSettings(root, api, vi.fn(), undefined, undefined, n, undefined, false, undefined, encryption);
  await flush();
  return root;
}

/** A person set up on one browser, a second without keys, and the server between them. */
async function world() {
  const s = server();
  const { first } = await set(s);
  const second = browser();
  const r = relay();
  const api = fakeApi({ ...s.api, ...r.calls, me: vi.fn(async () => ok(me)), sessions: vi.fn(async () => ok([])), blocks: vi.fn(async () => ok([])) } as unknown as Parameters<typeof fakeApi>[0]);
  const identity = first.kept.get(user)!.identity;
  return { s, r, api, first, second, identity };
}
type World = Awaited<ReturnType<typeof world>>;

/** The computer with the keys, showing its code in Settings. */
async function showing(t: World) {
  device('computer');
  const root = await settings(t.api, encryptionFor(t.first.store));
  await click(root, '[data-show]');
  await shown(root, '.qrcode');
  return { root, code: () => q(root, '.qrcode').getAttribute('data-code')! };
}

/** The new phone at the question about the recovery key. */
async function phoneGate(t: World, over: Partial<Encryption> = {}) {
  device('phone');
  const root = container();
  const mount = vi.fn();
  gateChats(root, encryptionFor(t.second.store, over), t.api, vi.fn(), mount);
  await shown(root, '#recovery-key');
  return { root, mount };
}

/** What a phone would ask with, holding the secret of `code`. */
async function ask(code: string, person = user, request = REQUEST, secret?: Uint8Array) {
  const keys = await newLinkKeys();
  const held = secret ?? parseShownCode(code)!.secret;
  return { keys, sent: joined(keys.publicKey, await stamp(held, 'gom/link/ask/v1', person, request, keys.publicKey)) };
}

const next = () => new Promise((r) => setTimeout(r, LINK_POLL_MS + 100));

afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

// no requirement: the app's bytes (`KeyFlowsTest.kt` expects the same), so that a phone's stamp fits in a browser
it('stamps as the app does', async () => {
  const of = { secret: SECRET, label: 'gom/link/ask/v1', userId: 'u1', requestId: REQUEST };
  const made = await pageStamp(of, new Uint8Array(32).fill(3));
  expect([...made].map((b) => b.toString(16).padStart(2, '0')).join('')).toBe('d682572c02c54ee2998f18dda91f58538fea6c9a636d3edb8b532abc5301c7ca');
});

describe('a computer only shows codes', () => {
  it('E2E-120: Settings on a computer offers to show a code and not to scan', async () => {
    const c = camera();
    const t = await world();
    device('computer');
    const root = await settings(t.api, encryptionFor(t.first.store));
    await shown(root, '[data-show]');
    expect(root.querySelector('[data-scan]')).toBeNull();
    expect(c.getUserMedia).not.toHaveBeenCalled();
  });

  it('E2E-120: the Linux app is a computer, even on a touch screen', async () => {
    const t = await world();
    device('phone');
    vi.stubGlobal('gomDesktop', { postMessage: () => undefined });
    const root = await settings(t.api, encryptionFor(t.first.store));
    await shown(root, '[data-show]');
    expect(root.querySelector('[data-scan]')).toBeNull();
  });

  it('E2E-120: a new computer is offered no scan where it is asked for the recovery key', async () => {
    const t = await world();
    device('computer');
    const root = container();
    gateChats(root, encryptionFor(t.second.store), t.api, vi.fn(), vi.fn());
    await shown(root, '#recovery-key');
    expect(root.querySelector('[data-scan-code]')).toBeNull();
    expect(root.querySelector('[data-from-device]')).not.toBeNull();
  });

  it('E2E-120: a computer without the keys is offered no scan in Settings', async () => {
    const t = await world();
    device('computer');
    const root = await settings(t.api, encryptionFor(t.second.store));
    await shown(root, '[data-enter-key]');
    expect(root.querySelector('[data-scan-code]')).toBeNull();
    expect(root.querySelector('[data-scan]')).toBeNull();
  });

  it('E2E-29: a computer says what to do when the other device is a computer too', async () => {
    const t = await world();
    device('computer');
    const root = await settings(t.api, encryptionFor(t.first.store));
    await says(root, say.link.addNoteComputer);
    document.body.replaceChildren();
    const gate = container();
    gateChats(gate, encryptionFor(t.second.store), t.api, vi.fn(), vi.fn());
    await click(gate, '[data-from-device]');
    await says(gate, say.link.showComputer);
  });
});

describe('the computer with the keys shows a code', () => {
  it('E2E-121: the code holds the request and a secret, is no web address, and the secret is never sent', async () => {
    const t = await world();
    const c = await showing(t);
    const code = c.code();
    const { id, secret } = parseShownCode(code)!;
    expect(code.startsWith('GOM LINK 2 ')).toBe(true);
    expect(id).toBe(REQUEST);
    expect(secret).toHaveLength(32);
    expect(() => new URL(code)).toThrow();
    const phone = await ask(code);
    t.r.asks(phone.sent);
    await next();
    await click(c.root, '[data-send-keys]');
    await says(c.root, say.link.sent('Gom on Android'));
    const everything = JSON.stringify([t.s.sent, ...Object.values(t.r.calls).map((f) => f.mock.calls)]);
    const base64 = toBase64(secret);
    for (const form of [base64, base64.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''), [...secret].join(',')]) expect(everything).not.toContain(form);
  });

  it('E2E-122: the new device is named with a warning, nothing is sent until confirmed, then stamped keys sealed to it', async () => {
    const t = await world();
    const c = await showing(t);
    const phone = await ask(c.code());
    const secret = parseShownCode(c.code())!.secret;
    t.r.asks(phone.sent);
    await next();
    await says(c.root, say.link.confirmTitle('Gom on Android'));
    expect(c.root.textContent).toContain(say.link.warningShown);
    expect(t.r.calls.answerLink).not.toHaveBeenCalled();
    await click(c.root, '[data-send-keys]');
    await says(c.root, say.link.sent('Gom on Android'));
    const sent = fromBase64(t.r.calls.answerLink.mock.calls[0]![1]);
    expect(sent).toHaveLength(144);
    const sealed = sent.subarray(0, 112);
    expect([...sent.subarray(112)]).toEqual([...await stamp(secret, 'gom/link/answer/v1', user, REQUEST, phone.keys.publicKey, sealed)]);
    const opened = (await phone.keys.open(user, REQUEST, sealed))!;
    expect([[...opened.accountSecret], [...opened.backupKey]]).toEqual([[...t.identity.accountSecret], [...t.identity.backupKey]]);
  });

  it.each([
    ['made with another secret', (code: string) => ask(code, user, REQUEST, SECRET)],
    ['made for another person', (code: string) => ask(code, 'someone-else')],
    ['made for another request', (code: string) => ask(code, user, 'another')],
    ['moved onto another key', async (code: string) => { const real = await ask(code); const other = await newLinkKeys(); real.sent.set(other.publicKey); return real; }],
  ])('E2E-122: a request stamped wrongly, as %s, is refused and nothing is sent', async (_, make) => {
    const t = await world();
    const c = await showing(t);
    t.r.asks((await make(c.code())).sent);
    await next();
    await says(c.root, say.link.unmatched);
    expect(c.root.querySelector('[data-send-keys]')).toBeNull();
    expect(t.r.calls.answerLink).not.toHaveBeenCalled();
  });

  it('E2E-122: cancelling at the question sends nothing', async () => {
    const t = await world();
    const c = await showing(t);
    t.r.asks((await ask(c.code())).sent);
    await next();
    await click(c.root, '[data-scan-cancel]');
    await shown(c.root, '[data-show]');
    expect(t.r.calls.answerLink).not.toHaveBeenCalled();
  });

  it('E2E-121: a code that has run out is said, and can be shown anew', async () => {
    const t = await world();
    const c = await showing(t);
    t.r.gone();
    await next();
    await says(c.root, say.link.expired);
    expect(c.root.querySelector('.qrcode')).toBeNull();
    expect(c.root.querySelector('[data-show]')).not.toBeNull();
  });

  it('E2E-121: its 2 minutes end the code with no word from the server', async () => {
    const t = await world();
    device('computer');
    const root = await settings(t.api, encryptionFor(t.first.store));
    await shown(root, '[data-show]');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    q(root, '[data-show]').click();
    await vi.waitFor(() => expect(root.querySelector('.qrcode')).not.toBeNull());
    t.r.calls.askedLink.mockImplementation(async () => fail('network', 0));
    await vi.advanceTimersByTimeAsync(120_000);
    await vi.waitFor(() => expect(root.textContent).toContain(say.link.expired));
    expect(root.querySelector('.qrcode')).toBeNull();
  });
});

describe('a new phone scans the computer', () => {
  it('E2E-125: a phone is offered the scan where it is asked for the recovery key', async () => {
    const t = await world();
    const phone = await phoneGate(t);
    expect(q(phone.root, '[data-scan-code]').textContent).toBe(say.link.scanComputer);
  });

  it('E2E-125: a phone without the keys is offered the scan in Settings', async () => {
    const t = await world();
    device('phone');
    const root = await settings(t.api, encryptionFor(t.second.store));
    await shown(root, '[data-scan-code]');
    expect(q(root, '[data-scan-code]').textContent).toBe(say.link.scanComputer);
  });

  /** The phone has scanned and asked; `answer` is what the computer would send back. */
  async function scanned(over: Partial<Encryption> = {}) {
    const t = await world();
    const c = camera();
    const phone = await phoneGate(t, over);
    await click(phone.root, '[data-scan-code]');
    await vi.waitFor(() => expect(c.getUserMedia).toHaveBeenCalled());
    c.look(shownCode(REQUEST, SECRET));
    await vi.waitFor(() => expect(t.r.calls.askLink).toHaveBeenCalled(), { timeout: 3000 });
    const publicKey = t.r.asked!.subarray(0, 32);
    async function answer({ keys = t.identity, secret = SECRET as Uint8Array, person = user, request = REQUEST, bound = publicKey } = {}) {
      const sealed = await sealKeys(publicKey, user, REQUEST, keys);
      t.r.answers(joined(sealed, await stamp(secret, 'gom/link/answer/v1', person, request, bound, sealed)));
    }
    return { t, c, ...phone, publicKey, answer };
  }

  it('E2E-121, E2E-21: it sends its stamped public key and the camera goes off', async () => {
    const p = await scanned();
    const asked = p.t.r.asked!;
    expect(asked).toHaveLength(64);
    expect([...asked.subarray(32)]).toEqual([...await stamp(SECRET, 'gom/link/ask/v1', user, REQUEST, p.publicKey)]);
    expect(p.c.stop).toHaveBeenCalled();
    await says(p.root, say.link.confirmThere);
  });

  it('E2E-123, E2E-9: stamped keys are taken, and the chats open', async () => {
    const p = await scanned();
    await next();
    expect(p.mount).not.toHaveBeenCalled();
    await p.answer();
    await vi.waitFor(() => expect(p.mount).toHaveBeenCalled(), { timeout: 5000 });
    const kept = p.t.second.kept.get(user)!.identity;
    expect(kept.accountSecret).toEqual(p.t.identity.accountSecret);
    expect(kept.backupKey).toEqual(p.t.identity.backupKey);
  });

  it.each([
    ['made with another secret', { secret: new Uint8Array(32).fill(8) }],
    ['made for another person', { person: 'someone-else' }],
    ['made for another request', { request: 'another' }],
    ['made for another key', { bound: new Uint8Array(32).fill(8) }],
  ])('E2E-123: keys stamped wrongly, as %s, are refused and nothing is kept', async (_, wrong) => {
    const p = await scanned();
    await p.answer(wrong);
    await says(p.root, say.link.mismatch);
    expect(p.t.second.kept.size).toBe(0);
    expect(p.mount).not.toHaveBeenCalled();
  });

  it('E2E-123: keys with no stamp at all are refused', async () => {
    const p = await scanned();
    p.t.r.answers(await sealKeys(p.publicKey, user, REQUEST, p.t.identity));
    await says(p.root, say.link.mismatch);
    expect(p.t.second.kept.size).toBe(0);
  });

  it('E2E-22: stamped keys that are not this account\'s are refused', async () => {
    const p = await scanned();
    await p.answer({ keys: { ...p.t.identity, accountSecret: fromBase64(btoa('x'.repeat(32))) } });
    await says(p.root, say.link.mismatch);
    expect(p.t.second.kept.size).toBe(0);
  });

  it('E2E-121: a code someone else has scanned is said to be used', async () => {
    const t = await world();
    const c = camera();
    const phone = await phoneGate(t);
    t.r.asks(new Uint8Array(64));
    await click(phone.root, '[data-scan-code]');
    await vi.waitFor(() => expect(c.getUserMedia).toHaveBeenCalled());
    c.look(shownCode(REQUEST, SECRET));
    await says(phone.root, say.errors.linkGone);
  });

  it('E2E-21: going back turns the camera off', async () => {
    const t = await world();
    const c = camera();
    const phone = await phoneGate(t);
    await click(phone.root, '[data-scan-code]');
    await vi.waitFor(() => expect(c.getUserMedia).toHaveBeenCalled());
    await flush();
    await click(phone.root, '[data-scan-cancel]');
    await vi.waitFor(() => expect(c.stop).toHaveBeenCalled());
    await shown(phone.root, '#recovery-key');
    expect(t.r.calls.askLink).not.toHaveBeenCalled();
  });

  it('E2E-29: with the camera refused, a new recovery key on the other device is the way', async () => {
    const t = await world();
    camera(true);
    const phone = await phoneGate(t);
    await click(phone.root, '[data-scan-code]');
    await says(phone.root, say.link.noCameraNew);
  });

  // no requirement: E2E-30 was dropped; the pages still say it where an app gives no camera
  it('an app too old to give the camera is told to update, and no camera is asked for', async () => {
    const t = await world();
    const c = camera();
    const phone = await phoneGate(t, { inApp: true, canScan: () => false });
    await click(phone.root, '[data-scan-code]');
    await says(phone.root, say.link.updateNew);
    expect(c.getUserMedia).not.toHaveBeenCalled();
  });

  it('E2E-21, E2E-123: Settings offers it too, and with the keys here Chats opens anew', async () => {
    const t = await world();
    const c = camera();
    device('phone');
    const open = vi.fn();
    const root = await settings(t.api, encryptionFor(t.second.store, { open }));
    await shown(root, '[data-scan-code]');
    expect(c.getUserMedia).not.toHaveBeenCalled();
    q(root, '[data-scan-code]').click();
    await vi.waitFor(() => expect(c.getUserMedia).toHaveBeenCalled());
    c.look(shownCode(REQUEST, SECRET));
    await vi.waitFor(() => expect(t.r.calls.askLink).toHaveBeenCalled(), { timeout: 3000 });
    const publicKey = t.r.asked!.subarray(0, 32);
    const sealed = await sealKeys(publicKey, user, REQUEST, t.identity);
    t.r.answers(joined(sealed, await stamp(SECRET, 'gom/link/answer/v1', user, REQUEST, publicKey, sealed)));
    await vi.waitFor(() => expect(open).toHaveBeenCalled(), { timeout: 5000 });
    expect(t.second.kept.get(user)!.identity.accountSecret).toEqual(t.identity.accountSecret);
  });
});
