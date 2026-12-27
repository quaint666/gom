import { beforeEach, describe, expect, it, vi } from 'vitest';
import { limits } from '../Scripts/limits.js';
import { reloadOnNewLink } from '../Scripts/linksecret.js';
import { mountSettings } from '../Scripts/pages/settings.js';
import { errorText } from '../Scripts/text.js';
import type { Pusher } from '../Scripts/push.js';
import { at, C1, chat, later, me, msg, startChat } from './chat-harness.js';
import { fail, fakeApi, flush, ok, text } from './helpers.js';

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); localStorage.clear(); });

const G = '33333333-3333-4333-8333-333333333333';
const group = chat(G, 'Nhà', { kind: 'group', title: 'Nhà', peer: null });
const type = async (value: string) => { const f = root.querySelector<HTMLTextAreaElement>('.composer textarea')!; f.value = value; f.setSelectionRange(value.length, value.length); f.dispatchEvent(new Event('input', { bubbles: true })); await flush(); };

describe('chat: what an open page holds goes stale', () => {
  // no requirement: no line says how soon an open page hears of a new member
  it('asks for the members again when the group changes, so a new one can be named', async () => {
    const member = (id: string, name: string, isMe = false) => ({ id, displayName: name, gomId: name, role: 'member', isMe });
    let members = [member(me.id, 'Mẹ', true)];
    const h = startChat(root, { path: `/c/${G}`, chats: [group], api: { groupMembers: vi.fn(async () => ok([...members])) } });
    await flush();
    members = [...members, member('u-lan', 'Lan')];
    h.handlers().conversations();
    await flush(); await flush();
    await type('@');
    expect(text(root)).toContain('Lan');
  });

  // no requirement: the page reads "me" once; what Settings changed reaches it when the chats are shown again
  it('reads your account again when the chats are shown again', async () => {
    let receipts = false;
    const h = startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], api: { me: vi.fn(async () => ok({ ...me, readReceipts: receipts })) } });
    await flush();
    receipts = true;
    root.dispatchEvent(new Event('gom-shown'));
    await flush();
    await type('a');
    expect(h.live.typing).toHaveBeenCalledWith(C1);
  });

  it('MSG-46: takes the quoted words away with the message that expired', async () => {
    const gone = { ...msg(1, 'minh', 'mật mã cửa'), expiresAt: at(12, 45) };
    const answer = { ...msg(2, 'mom', 'nhớ rồi'), reply: { id: gone.id, sender: gone.sender, snippet: gone.body } };
    const h = startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [gone, answer] } });
    await flush();
    expect(text(root)).toContain('mật mã cửa');
    later.ms = 20 * 60_000;
    for (const t of h.timers.filter((t) => t.live)) t.fn();
    await flush();
    expect(text(root)).not.toContain('mật mã cửa');
    expect(text(root)).toContain('Tin nhắn không còn hiển thị');
  });
});

describe('words: a limit the server holds', () => {
  const set = (over: object) => { document.body.dataset['limits'] = JSON.stringify({ ...limits(), ...over }); };

  // no requirement: CLAUDE.md, one source for a limit; the words say the server's number
  it('says the number the page was served with', async () => {
    const before = document.body.dataset['limits']!;
    set({ stickersPerPack: 7, stickerPacksPerPerson: 3 });
    expect(errorText(fail('pack_full', 409))).toContain('7 nhãn dán');
    expect(errorText(fail('too_many_packs', 409))).toContain('3 bộ');
    document.body.dataset['limits'] = before;
  });
});

describe('notifications: "Để sau"', () => {
  it('NOT-1: is forgotten once notifications are turned on in Settings, so a lost subscription is asked about again', async () => {
    localStorage.setItem('gom-push-later', '1');
    const pusher = { support: () => 'ok', permission: () => 'default', subscribe: async () => ({ endpoint: 'https://push.test/1', p256dh: 'k', auth: 'a' }), current: async () => null, unsubscribe: async () => undefined, clear: () => undefined } as unknown as Pusher;
    mountSettings(root, fakeApi({ me: vi.fn(async () => ok(me)), pushState: vi.fn(async () => ok({ key: 'K', subscribed: false, level: 'words' })), sessions: vi.fn(async () => ok([])) }), vi.fn(), undefined, pusher);
    await flush();
    const toggle = root.querySelector<HTMLInputElement>('[data-push-switch]')!;
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    await flush(); await flush();
    expect(localStorage.getItem('gom-push-later')).toBeNull();
  });
});

describe('join and reset: a second link in the same tab', () => {
  // no requirement: INV-14 keeps the secret after "#", so a new link changes only that and the browser does not load the page again
  it('loads the page again when the secret in the address changes', () => {
    const page = new EventTarget();
    const reload = vi.fn();
    reloadOnNewLink('join', page, reload);
    reloadOnNewLink('home', new EventTarget(), reload);
    page.dispatchEvent(new Event('hashchange'));
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('chat: videos', () => {
  const pick = async (file: File) => {
    const input = root.querySelector<HTMLInputElement>('input[name="gallery"]')!;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush(); await flush(); await flush();
  };

  it('MED-9: sends the original when the smaller copy still does not fit and the original does', async () => {
    const big = new Blob([new Uint8Array(1)]);
    Object.defineProperty(big, 'size', { value: 45 * 1024 * 1024 + 1 });
    class Huge extends File { override get size() { return 45 * 1024 * 1024 + 1; } }
    const upload = vi.fn(async (_c: string, _f: File) => fail('network', 0));
    const original = new File([new Uint8Array(9)], 'a.mov', { type: 'video/quicktime' });
    const RealFile = File;
    vi.stubGlobal('File', Huge);   // what the page makes of the converted copy is over the limit
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], api: { upload }, prepareVideo: vi.fn(async () => ({ video: big, poster: null })) });
    await flush();
    await pick(original);
    vi.stubGlobal('File', RealFile);
    expect(upload.mock.calls[0]?.[1]).toBe(original);
  });

  it('MED-9: an original of exactly 45 MB still goes as it is when its copy came out bigger', async () => {
    const limit = 45 * 1024 * 1024;
    const copy = new Blob([new Uint8Array(1)]);
    Object.defineProperty(copy, 'size', { value: limit + 1 });
    class Huge extends File { override get size() { return limit + 1; } }
    class Full extends File { override get size() { return limit; } }
    const upload = vi.fn(async (_c: string, _f: File) => fail('network', 0));
    const original = new Full([new Uint8Array(9)], 'a.mov', { type: 'video/quicktime' });
    vi.stubGlobal('File', Huge);
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], api: { upload }, prepareVideo: vi.fn(async () => ({ video: copy, poster: null })) });
    await flush();
    await pick(original);
    vi.unstubAllGlobals();
    expect(upload.mock.calls[0]?.[1]).toBe(original);
  });

  // no requirement: a video left behind in the viewer would be heard over the next picture
  it('stops the video when the viewer steps to another picture', async () => {
    const video = (id: string) => ({ id, kind: 'video' as const, name: `${id}.mp4`, size: 10, width: 4, height: 3, durationMs: 1000 });
    const paused: string[] = [];
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) { paused.push(this.getAttribute('src')!); });
    const shown = { ...msg(1, 'minh', '', at(10)), attachments: [video('v1'), video('v2')] };
    const listed = shown.attachments.map((attachment) => ({ attachment, messageId: shown.id, seq: 1, createdAt: shown.createdAt, sender: shown.sender, body: '' }));
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastSeq: 1 })], history: { [C1]: [shown] }, api: { media: vi.fn(async (_c: string, kind: string) => ok({ items: kind === 'image' ? listed : [], hasMore: false })) } });
    const click = async (selector: string) => { root.querySelector<HTMLElement>(selector)!.click(); await flush(); await flush(); };
    await flush();
    await click('[data-info-page-open]');
    await click('[data-group-row="media"]');
    await click('[data-info-pic="v1"]');
    paused.length = 0;
    await click(root.querySelector('[data-viewer-next]') !== null ? '[data-viewer-next]' : '[data-viewer-prev]');
    expect(paused).toContain('/api/attachments/v1');
    pause.mockRestore();
  });
});
