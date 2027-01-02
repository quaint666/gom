/** The chat page over a made-up keeper of encrypted chats' keys: where it draws what the keeper gives. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SealedChats } from '../Scripts/chat/sealed.js';
import { C1, chat, msg, startChat } from './chat-harness.js';
import { flush, ok } from './helpers.js';

function start(over: Partial<SealedChats> = {}) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const sealedChats: SealedChats = {
    open: vi.fn(async () => undefined), listen: vi.fn(), isSealed: () => true, blocked: () => false,
    lines: (_c, messages) => new Map([[messages.at(-1)?.id ?? '', ['từ đây']], ['', ['sau cùng']]]),
    draw: (into, _c, part) => { into.textContent = part; },
    ...over,
  };
  const send = vi.fn(async (_c: string, clientId: string) => ok({ ...msg(3, 'mom', 'chào'), clientId }));
  startChat(root, { path: `/c/${C1}`, chats: [{ ...chat(C1, 'Nhà'), kind: 'group' }], history: { [C1]: [msg(1, 'minh', 'một'), msg(2, 'minh', 'hai')] }, encrypted: true, sealedChats, api: { send, groupMembers: vi.fn(async () => ok([])) } });
  return { root, send, sealedChats };
}
const thread = (root: HTMLElement) => [...root.querySelectorAll('.msgs [data-msg], .msgs [data-key-line]')].map((e) => e.hasAttribute('data-key-line') ? e.textContent : e.textContent!.includes('một') ? 'một' : 'hai');
const type = async (root: HTMLElement, words: string) => {
  const field = root.querySelector<HTMLTextAreaElement>('textarea[name="message"]')!;
  field.value = words;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  root.querySelector<HTMLFormElement>('form.composer')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await flush();
  return field;
};

beforeEach(() => { localStorage.clear(); vi.stubGlobal('matchMedia', () => ({ matches: true })); });

describe('a group’s keys on the chat page', () => {
  it('E2E-41: an old readable message in a group offers no Edit, by the menu or by the up arrow, keys or not', async () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    startChat(root, { path: `/c/${C1}`, chats: [{ ...chat(C1, 'Nhà'), kind: 'group' }], history: { [C1]: [msg(1, 'mom', 'của tôi')] }, encrypted: true, api: { groupMembers: vi.fn(async () => ok([])) } });
    await flush();
    root.querySelector<HTMLButtonElement>('.msgs [data-msg] button[data-menu]')!.click();
    await flush();
    expect(root.querySelector('button[data-recall], button[data-reply]')).not.toBeNull();   // the menu of my own message is open
    expect(root.querySelector('button[data-edit]')).toBeNull();
    const field = root.querySelector<HTMLTextAreaElement>('textarea[name="message"]')!;
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    await flush();
    expect(field.value).toBe('');
  });

  it('E2E-90: draws what is said of the keys before the message it belongs to, and after the newest', async () => {
    const { root, sealedChats } = start();
    await flush();
    expect(thread(root)).toEqual(['một', 'từ đây', 'hai', 'sau cùng']);
    expect(sealedChats.open).toHaveBeenCalledWith(C1);
  });

  it('E2E-83: draws what the keeper has to say above the message field', async () => {
    const { root } = start();
    await flush();
    expect(root.querySelector('[data-group-keys="bar"]')!.textContent).toBe('bar');
  });

  it('E2E-105: offers who the keys are for in a group’s information', async () => {
    const { root } = start();
    await flush();
    root.querySelector<HTMLButtonElement>('[data-info]')!.click(); await flush();
    root.querySelector<HTMLButtonElement>('[data-group-row="safety"]')?.click(); await flush();
    expect(root.querySelector('[data-group-keys="members"]')!.textContent).toBe('members');
  });

  it('E2E-59: while the keys cannot be sealed under, what is typed stays and is not sent', async () => {
    const { root, send } = start({ blocked: () => true });
    await flush();
    const field = await type(root, 'chưa gửi được');
    expect(send).not.toHaveBeenCalled();
    expect(field.value).toBe('chưa gửi được');
  });
});
