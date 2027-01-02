import { beforeEach, describe, expect, it, vi } from 'vitest';
import { C1, chat, created, msg, startChat, type Harness } from './chat-harness.js';
import { fail, flush, ok } from './helpers.js';

/** The queue of unsent messages when one step of sending goes wrong. */

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

const chats = [chat(C1, 'Minh')];
const open = (into: HTMLElement, opts: Parameters<typeof startChat>[1] = {}) => startChat(into, { chats, path: `/c/${C1}`, ...opts });
const down = () => vi.fn(async () => fail('network', 0));
const say = async (into: HTMLElement, words: string) => {
  const box = into.querySelector<HTMLTextAreaElement>('.composer textarea')!;
  box.value = words;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  into.querySelector('form.composer')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await flush();
};
const stored = (h: Harness) => h.outbox.items.map((i) => i.body);
const shown = (words: string) => [...root.querySelectorAll('[data-msg]')].filter((e) => e.textContent!.includes(words)).length;
const item = (clientId: string, body: string) => ({ conversation: C1, clientId, body, createdAt: '2026-12-10T10:00:00Z' });
const mine = (body: string, clientId: string) => ({ ...msg(2, 'mom', body), clientId });

describe('unsent messages when a step goes wrong', () => {
  it('DLV-9: keeps them when the list of chats cannot be loaded, and sends them once it can', async () => {
    const conversations = vi.fn().mockResolvedValueOnce(fail('server', 500)).mockImplementation(async () => ok(structuredClone(chats)));
    const send = vi.fn(async (_c: string, clientId: string, body: string) => ok(mine(body, clientId)));
    const h = open(root, { outbox: [item('old-1', 'chờ nhé')], api: { conversations, send } });
    await flush();
    expect(stored(h)).toEqual(['chờ nhé']);
    expect(send).not.toHaveBeenCalled();

    h.handlers().state(true);   // the line is back
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(stored(h)).toEqual([]);
  });

  it('DLV-9: one with sealed files keeps their keys across a reload, and is sent only as sealed', async () => {
    const sealed = { id: 'f1', k: 'k', sha: 's', n: 3, kind: 'file' as const, name: 'a.pdf' };
    const attachment = { id: 'f1', kind: 'file' as const, name: 'a.pdf', size: 3, width: null, height: null, sealed };
    const first = open(root, { outbox: [{ ...item('old-1', 'tệp đây'), attachments: [attachment] }], api: { sendFiles: down(), send: down() } });
    await flush();
    expect(first.outbox.items[0]!.attachments![0]).toMatchObject({ sealed });

    const sendFiles = vi.fn(async (_c: string, clientId: string, body: string) => ok(mine(body, clientId)));
    const send = vi.fn(async () => fail('network', 0));
    const again = document.createElement('div');
    document.body.append(again);
    const second = open(again, { outbox: first.outbox.items, api: { sendFiles, send } });
    await flush();
    expect(sendFiles).toHaveBeenCalledWith(C1, 'old-1', 'tệp đây', [sealed], undefined, undefined);
    expect(send).not.toHaveBeenCalled();
    expect(second.outbox.items).toEqual([]);
  });

  it('MSG-7: a send that met a newer step of the chat\'s keys waits and goes again, and is not said to have failed', async () => {
    const send = vi.fn().mockResolvedValueOnce(fail('keys_stale', 409)).mockImplementation(async (_c: string, clientId: string, body: string) => ok(mine(body, clientId)));
    const h = open(root, { api: { send } });
    await flush();
    await say(root, 'chào');
    expect(root.querySelector('button[data-retry]')).toBeNull();

    h.handlers().state(true);
    await flush();

    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![1]).toBe(send.mock.calls[0]![1]);
    expect(stored(h)).toEqual([]);
  });

  it('DLV-9: a second tab adds its message beside the first tab\'s, not in its place', async () => {
    const h = open(root, { api: { send: down() } });
    await flush();
    const other = document.createElement('div');
    document.body.append(other);
    open(other, { api: { send: down() }, secondTab: true });
    await flush();
    await say(root, 'từ thẻ một');
    await say(other, 'từ thẻ hai');
    expect(stored(h)).toEqual(['từ thẻ một', 'từ thẻ hai']);
  });

  it('DLV-9: a message one tab has sent is not written back by another still trying', async () => {
    const h = open(root, { api: { send: down() } });
    await flush();
    await say(root, 'một lần thôi');
    const other = document.createElement('div');
    document.body.append(other);
    open(other, { secondTab: true, api: { send: vi.fn(async (_c: string, clientId: string, body: string) => ok(mine(body, clientId))) } });
    await flush();
    expect(stored(h)).toEqual([]);

    h.timers.filter((t) => t.live).forEach((t) => t.fn());   // the first tab tries again, and fails again
    await flush();
    expect(stored(h)).toEqual([]);
  });

  it('DLV-9: a message sent while the first list is still loading shows once and is kept once', async () => {
    let release!: () => void;
    const first = new Promise<void>((r) => { release = r; });
    let asked = 0;
    const h = open(root, { api: { send: down(), conversations: vi.fn(async () => { if (asked++ === 0) await first; return ok(structuredClone(chats)); }) } });
    await flush();
    h.handlers().state(true);   // the socket connects and asks for the list again, which answers first
    await flush();
    await say(root, 'sớm');
    release();
    await flush();
    expect(shown('sớm')).toBe(1);
    expect(stored(h)).toEqual(['sớm']);
  });

  it('DLV-9: once the live connection brings the message, it is no longer held as unsent, though its answer was lost', async () => {
    const h = open(root, { api: { send: down() } });
    await flush();
    await say(root, 'xin chào');
    h.handlers().event(C1, created(mine('xin chào', 'new-1')));
    await flush();
    expect(shown('xin chào')).toBe(1);
    expect(stored(h)).toEqual([]);
  });

  it('DLV-9: brought by the live connection before the answer fails, it is not written back', async () => {
    let answer: (r: unknown) => void = () => undefined;
    const h = open(root, { api: { send: vi.fn(() => new Promise((r) => { answer = r; })) } });
    await flush();
    await say(root, 'xin chào');
    h.handlers().event(C1, created(mine('xin chào', 'new-1')));
    await flush();
    expect(stored(h)).toEqual([]);
    answer(fail('network', 0));
    await flush();
    expect(stored(h)).toEqual([]);
  });
});
