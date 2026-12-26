import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Shown } from '../Scripts/chat/model.js';
import type { Safety } from '../Scripts/e2e/safety.js';
import { C1, chat, msg, startChat } from './chat-harness.js';
import { flush, ok } from './helpers.js';

const NUMBER = '11111 22222 33333 44444 55555 66666 77777 88888 99999 00000 12345 67890';
const NEW = '99999 88888 77777 66666 55555 44444 33333 22222 11111 00000 54321 09876';

/** The chat page over a made-up keeper of the other person's key. */
function start(first: Partial<Safety> = {}) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  let now: Safety = { number: NUMBER, verified: false, waiting: null, ...first };
  const safety = {
    read: vi.fn(async () => ({ ...now })),
    verify: vi.fn(async (_c: string, number: string | null) => { now = { ...now, verified: number !== null }; }),
    approve: vi.fn(async (_c: string, number: string) => { now = { number, verified: false, waiting: null }; }),
  };
  const send = vi.fn(async (_c: string, clientId: string) => ok({ ...msg(2, 'mom', 'chào'), clientId }));
  const page = startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, encrypted: true, safety, api: { send } });
  return { root, safety, send, page };
}

const open = async (root: HTMLElement) => {
  root.querySelector<HTMLButtonElement>('[data-info]')!.click(); await flush();
  root.querySelector<HTMLButtonElement>('[data-group-row="safety"]')!.click(); await flush();
};
const shown = (root: HTMLElement, what: string) => root.querySelector(what)?.textContent?.replace(/\s+/g, ' ').trim();
const type = async (root: HTMLElement, words: string) => {
  const field = root.querySelector<HTMLTextAreaElement>('textarea[name="message"]')!;
  field.value = words;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  root.querySelector<HTMLFormElement>('form.composer')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await flush();
  return field;
};

beforeEach(() => { localStorage.clear(); vi.stubGlobal('matchMedia', () => ({ matches: true })); });

describe('the safety number on the chat page', () => {
  it('E2E-63: a message whose sender only the server vouches for says it is not checked, and others do not', async () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [{ ...msg(1, 'minh', 'giả'), unchecked: true } as Shown, msg(2, 'minh', 'thật')] }, encrypted: true });
    await flush();
    const notes = [...root.querySelectorAll('[data-unchecked]')];
    expect(notes).toHaveLength(1);
    expect(notes[0]!.closest('[data-msg]')!.textContent).toContain('giả');
    expect(notes[0]!.textContent).toBe('Chưa kiểm tra được người gửi');
  });

  it('E2E-57: is shown in the chat’s information', async () => {
    const { root } = start();
    await flush();
    await open(root);
    expect(shown(root, '[data-safety-number]')).toBe(NUMBER);
  });

  it('E2E-57: says so while the other has no keys, and offers no mark', async () => {
    const { root } = start({ number: null });
    await flush();
    await open(root);
    expect(shown(root, '[data-safety]')).toContain('Minh chưa thiết lập mã hóa.');
    expect(root.querySelector('[data-safety-verify]')).toBeNull();
  });

  it('E2E-58: marks the other verified for the number shown, and takes the mark away', async () => {
    const { root, safety } = start();
    await flush();
    await open(root);
    root.querySelector<HTMLButtonElement>('[data-safety-verify]')!.click(); await flush();
    expect(safety.verify).toHaveBeenLastCalledWith(C1, NUMBER);
    expect(shown(root, '[data-safety]')).toContain('Đã xác minh');
    root.querySelector<HTMLButtonElement>('[data-safety-unverify]')!.click(); await flush();
    expect(safety.verify).toHaveBeenLastCalledWith(C1, null);
    expect(root.querySelector('[data-safety-verify]')).not.toBeNull();
  });

  it('E2E-59: a waiting key is said above the message field, with the new number; what is typed stays and is not sent', async () => {
    const { root, send } = start({ verified: true, waiting: NEW });
    await flush();
    expect(shown(root, '[data-safety-waiting]')).toContain('Khóa mã hóa của Minh đã thay đổi.');
    expect(shown(root, '[data-safety-waiting]')).toContain(NEW);
    const field = await type(root, 'chào');
    expect(send).not.toHaveBeenCalled();
    expect(field.value).toBe('chào');
  });

  it('E2E-59: approving the new key lets what was typed be sent', async () => {
    const { root, safety, send } = start({ verified: true, waiting: NEW });
    await flush();
    await type(root, 'chào');
    root.querySelector<HTMLButtonElement>('[data-safety-approve]')!.click(); await flush();
    expect(safety.approve).toHaveBeenCalledWith(C1, NEW);
    expect(root.querySelector('[data-safety-waiting]')).toBeNull();
    await type(root, 'chào');
    expect(send).toHaveBeenCalledOnce();
  });
});

describe('a one-to-one chat’s stuck keys on the chat page', () => {
  it('E2E-89: what the keeper offers is drawn above the message field, and nothing typed is sent', async () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const sealedChats = {
      open: async () => undefined, listen: () => undefined, isSealed: () => false, blocked: () => true, lines: () => new Map(),
      draw: (into: HTMLElement) => { into.textContent = 'Tạo lại khóa'; },
    };
    const send = vi.fn();
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: [msg(1, 'minh')] }, encrypted: true, sealedChats, api: { send } });
    await flush();
    expect(shown(root, '[data-group-keys="bar"]')).toBe('Tạo lại khóa');
    await type(root, 'chưa gửi được');
    expect(send).not.toHaveBeenCalled();
  });
});
