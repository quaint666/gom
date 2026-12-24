import { describe, expect, it, vi } from 'vitest';
import { C1, chat, msg, startChat } from './chat-harness.js';
import { flush, ok, text } from './helpers.js';

// The language is read as the words are first imported, so it is chosen before that: this file is English throughout.
vi.hoisted(() => { localStorage.setItem('gom-language', 'en'); });

describe('chat: pins in English', () => {
  it('ACC-14: counts the pinned messages in English', async () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const messages = [msg(1, 'minh', 'one'), msg(2, 'minh', 'two')];
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh')], history: { [C1]: messages }, api: { pins: vi.fn(async () => ok({ pins: messages })) } });
    await flush();
    expect(text(root.querySelector('[data-pin-all]')!)).toBe('2 messages');
  });
});
