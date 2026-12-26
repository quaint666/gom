import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../../Scripts/api.js';
import { C1, at, chat, created, msg, startChat } from '../chat-harness.js';
import { fill, ok } from '../helpers.js';

/** Where the conversation is scrolled to, seen on a real layout: what a person has in front of them. */

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement('div'); document.body.replaceChildren(root);
});

/** Sixty messages, far more than a phone shows at once. */
const many = (first = 1, count = 60): ChatMessage[] => Array.from({ length: count }, (_, i) => msg(first + i, i % 2 ? 'mom' : 'minh', `tin số ${first + i}`, at(10)));

const list = (): HTMLElement => root.querySelector<HTMLElement>('.msgs')!;
const row = (seq: number): HTMLElement | null => root.querySelector<HTMLElement>(`[data-msg="id${seq}"]`);
/** How far down the screen a message is, from the top of the list. */
const topOf = (seq: number): number => row(seq)!.getBoundingClientRect().top - list().getBoundingClientRect().top;
/** Wholly on screen, within the list. */
const inView = (e: Element | null): boolean => {
  if (e === null) return false;
  const [r, box] = [e.getBoundingClientRect(), list().getBoundingClientRect()];
  return r.height > 0 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
};
/** Two drawn frames: the browser has laid the page out and told it of any scroll. */
const settle = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
/** The reader moves up until this message is at the top. */
async function readFrom(seq: number): Promise<void> {
  list().scrollTop += topOf(seq);
  await settle();
}

async function open(opts: Parameters<typeof startChat>[1] = {}, newest = 60) {
  const h = startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastReadSeq: newest, lastSeq: newest })], history: { [C1]: many(1, newest) }, ...opts });
  await vi.waitFor(() => expect(row(newest)).not.toBeNull());
  await settle();
  return h;
}

describe('chat: where the conversation is scrolled to', () => {
  it('MSG-41: opens at the newest message when nothing is unread', async () => {
    await open();
    expect(inView(row(60))).toBe(true);
    expect(inView(row(1))).toBe(false);
  });

  it('MSG-41: opens with the first unread message at the top, under its divider', async () => {
    await open({ chats: [chat(C1, 'Minh', { lastReadSeq: 30, lastSeq: 60, unread: 15 })] });
    const divider = root.querySelector('.newdiv')!;
    expect(inView(divider)).toBe(true);
    expect(divider.getBoundingClientRect().top - list().getBoundingClientRect().top).toBeLessThan(30);
    expect(inView(row(31))).toBe(true);
    expect(inView(row(60))).toBe(false);
  });

  it('MSG-41: opens at the newest when the first unread message is further back than what was loaded', async () => {
    await open({ chats: [chat(C1, 'Minh', { lastReadSeq: 5, lastSeq: 160, unread: 100 })], history: { [C1]: many(101) }, hasMore: true }, 160);
    expect(inView(row(160))).toBe(true);
  });

  it('MSG-43: a short chat with unread messages, all of it in view, offers no way down and counts nothing as below', async () => {
    const h = startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastReadSeq: 1, lastSeq: 3, unread: 1 })], history: { [C1]: many(1, 3) } });
    await vi.waitFor(() => expect(row(3)).not.toBeNull());
    await settle();
    expect(list().scrollHeight).toBe(list().clientHeight);
    h.handlers().event(C1, created(msg(4, 'minh', 'tin nữa', at(11))));
    await vi.waitFor(() => expect(row(4)).not.toBeNull());
    await settle();
    expect(root.querySelector('[data-to-end]')).toBeNull();
    expect(root.querySelector('[data-jump-bottom]')).toBeNull();
  });

  it('MSG-42: a new message comes into view while the newest was in view', async () => {
    const h = await open();
    h.handlers().event(C1, created(msg(61, 'minh', 'một tin\ndài\nnhiều dòng', at(11))));
    await vi.waitFor(() => expect(row(61)).not.toBeNull());
    await settle();
    expect(inView(row(61))).toBe(true);
  });

  it('MSG-42: the newest stays in view while a long message is typed', async () => {
    await open();
    const field = root.querySelector<HTMLTextAreaElement>('textarea[name="message"]')!;
    const short = field.clientHeight;
    fill(root, 'textarea[name="message"]', 'một\nhai\nba\nbốn\nnăm');
    await settle();
    expect(field.clientHeight).toBeGreaterThan(short);
    expect(inView(row(60))).toBe(true);
  });

  it('MSG-43: a new message does not move what someone reading further up sees, and a button says how many and goes to them', async () => {
    const h = await open();
    await readFrom(20);
    const before = topOf(20);
    h.handlers().event(C1, created(msg(61, 'minh', 'tin mới', at(11))));
    await vi.waitFor(() => expect(row(61)).not.toBeNull());
    await settle();
    expect(Math.abs(topOf(20) - before)).toBeLessThan(2);
    const button = root.querySelector<HTMLButtonElement>('[data-jump-bottom]')!;
    expect(button.textContent).toContain('1 tin mới');
    button.click();
    await settle();
    expect(inView(row(61))).toBe(true);
  });

  it('MSG-43: reading further up, a button goes back to the newest', async () => {
    await open();
    await readFrom(5);
    expect(inView(row(60))).toBe(false);
    root.querySelector<HTMLButtonElement>('[data-to-end]')!.click();
    await settle();
    expect(inView(row(60))).toBe(true);
  });

  it('MSG-44: sending takes the conversation to the newest', async () => {
    await open({ api: { send: vi.fn(() => new Promise<never>(() => {})) } });
    await readFrom(5);
    fill(root, 'textarea[name="message"]', 'đây');
    root.querySelector('form.composer')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(inView(root.querySelector('[data-state="sending"], [data-state="queued"]'))).toBe(true);
  });

  it('MSG-45: loading older messages keeps the one being read where it is', async () => {
    const history = vi.fn(async (_id: string, before?: number) => ok(before === undefined
      ? { messages: many(41, 20).reverse(), hasMore: true, lastSeq: 60 } : { messages: many(1, 40).reverse(), hasMore: false, lastSeq: 60 }));
    await open({ api: { history }, chats: [chat(C1, 'Minh', { lastReadSeq: 60, lastSeq: 60 })] });
    list().scrollTop = 0;
    await settle();
    const before = topOf(41);
    root.querySelector<HTMLButtonElement>('[data-older]')!.click();
    await vi.waitFor(() => expect(row(1)).not.toBeNull());
    await settle();
    expect(Math.abs(topOf(41) - before)).toBeLessThan(2);
  });
});
