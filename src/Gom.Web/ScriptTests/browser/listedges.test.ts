import { beforeEach, describe, expect, it, vi } from 'vitest';
import { C1, chat, startChat } from '../chat-harness.js';

/** The edges of the chat list's parts, seen on a real layout with a scrollbar that takes room, as on a computer. */

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement('div'); document.body.replaceChildren(root);
  // A headless browser hides its own scrollbars; one that is styled is drawn and takes its width.
  const bar = document.createElement('style');
  bar.textContent = '* { scrollbar-width: auto !important; scrollbar-color: auto !important; } ::-webkit-scrollbar { width: 10px; }';
  document.head.append(bar);
});

const edges = (selector: string): [number, number] => {
  const box = root.querySelector(selector)!.getBoundingClientRect();
  return [Math.round(box.left), Math.round(box.right)];
};

describe('chat list: the parts above the list and the list itself', () => {
  // no requirement: how the edges of the chat list line up
  it('the announcement card ends where the choice above it ends', async () => {
    startChat(root, { chats: [{ ...chat(C1, 'Bảng tin'), kind: 'announce' }] });
    await vi.waitFor(() => expect(root.querySelector('.board-row')).not.toBeNull());
    expect(edges('.board-row > *')).toEqual(edges('.list-filter .seg'));
  });
});
