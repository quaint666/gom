import { beforeEach, describe, expect, it, vi } from 'vitest';
import { C1, C2, at, chat, msg, startChat } from './chat-harness.js';
import { flush, ok } from './helpers.js';

const C3 = '33333333-3333-4333-8333-333333333333';
const C4 = '44444444-4444-4444-8444-444444444444';
// With encryption on: one-to-one chats are encrypted, a group is not.
const chats = [chat(C1, 'Minh', { lastSeq: 1 }), chat(C2, 'Lan'), chat(C3, 'Cả nhà', { kind: 'group', peer: null }), chat(C4, 'Tổ', { kind: 'group', peer: null })];
const text = (e: Element) => e.textContent!.replace(/\s+/g, ' ').trim();

/** This device has its person's keys: what it sends to any group is sealed. */
const groupKeys = { open: async () => undefined, listen: () => undefined, isSealed: () => false, blocked: () => false, lines: () => new Map<string, string[]>(), draw: () => undefined };

/** The chat page with "Forward" chosen on the one message of this conversation. */
async function forwarding({ from = C1, encrypted = true, keys = false } = {}) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const send = vi.fn(async (conversation: string, clientId: string, body: string) => ok({ ...msg(1, 'mom', body, at(11), conversation), id: `fw-${clientId}`, clientId }));
  startChat(root, { path: `/c/${from}`, chats, history: { [from]: [msg(1, 'minh', 'Tối nay ăn gì?', at(10), from)] }, encrypted, api: { send }, ...(keys ? { sealedChats: groupKeys } : {}) });
  await flush();
  const press = async (selector: string) => { root.querySelector<HTMLButtonElement>(selector)!.click(); await flush(); await flush(); };
  await press('[data-msg="id1"] button[data-menu]');
  await press('button[data-forward]');
  const sendTo = async (...ids: string[]) => {
    for (const id of ids) {
      const box = root.querySelector<HTMLInputElement>(`[data-forward-pick="${id}"]`)!;
      box.checked = true;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await flush();
    await press('[data-forward-send]');
  };
  const question = () => root.querySelector('[data-question]');
  return { root, send, press, sendTo, question };
}

beforeEach(() => localStorage.clear());

describe('passing a message on out of an encrypted chat', () => {
  it('E2E-76: warns that the server will be able to read it, naming the chat, before anything is sent', async () => {
    const { send, sendTo, question } = await forwarding();
    await sendTo(C3);
    expect(text(question()!)).toContain('Cuộc trò chuyện đó không mã hóa: máy chủ sẽ đọc được.');
    expect(text(question()!.querySelector('[data-question-thing]')!)).toBe('Cả nhà');
    expect(send).not.toHaveBeenCalled();
  });

  it('E2E-76: cancelling sends nothing, to any of the chats ticked, and goes back to the list', async () => {
    const { root, send, press, sendTo, question } = await forwarding();
    await sendTo(C2, C3);
    await press('[data-question-no]');
    expect(question()).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(root.querySelector<HTMLInputElement>(`[data-forward-pick="${C3}"]`)!.checked).toBe(true);
    await press('[data-forward-send]');
    expect(question()).not.toBeNull();   // asked again, not remembered as agreed
    expect(send).not.toHaveBeenCalled();
  });

  it('E2E-76: names only the chats that are not encrypted, and sends to all of them once agreed', async () => {
    const { send, press, sendTo, question } = await forwarding();
    await sendTo(C2, C3, C4);
    expect(text(question()!.querySelector('[data-question-thing]')!)).toBe('Cả nhà, Tổ');
    expect(text(question()!)).toContain('Các cuộc trò chuyện đó không mã hóa');
    await press('[data-question-yes]');
    expect(send.mock.calls.map((c) => c[0])).toEqual([C2, C3, C4]);
    expect(question()).toBeNull();
  });

  it.each([
    ['into another encrypted chat', { to: C2 }],
    ['out of a chat that is not encrypted', { from: C3, to: C4 }],
    ['with encryption off', { encrypted: false, to: C3 }],
    ['into a group this device seals what it sends to', { keys: true, to: C3 }],
  ])('E2E-76: does not ask %s', async (_, { to, ...where }) => {
    const { send, sendTo, question } = await forwarding(where);
    await sendTo(to);
    expect(question()).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
