import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attachment, ChatMessage } from '../../Scripts/api.js';
import { C1, chat, msg, startChat } from '../chat-harness.js';

/** A reaction's badge beside the time of a message with no padding under it, on a real layout. */

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement('div'); document.body.replaceChildren(root);
});

const picture: Attachment = { id: 'p1', kind: 'image', name: 'a.webp', size: 2048, width: 400, height: 300 };
const liked = [{ emoji: '😆', users: [{ id: 'u-minh', displayName: 'Minh' }] }];
const history: ChatMessage[] = [
  { ...msg(1, 'mom', ''), sticker: '1f382', reactions: liked },
  { ...msg(2, 'minh', ''), sticker: '1f382', reactions: liked },
  { ...msg(3, 'mom', ''), attachments: [picture], reactions: liked },
  { ...msg(4, 'minh', ''), attachments: [{ ...picture, id: 'p2' }], reactions: liked },
  { ...msg(5, 'mom', '😀'), reactions: liked },
  { ...msg(6, 'minh', '😀'), reactions: liked },
];

const settle = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
const touches = (a: Element, b: Element): boolean => {
  const [x, y] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
  return x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom;
};

describe('chat: a reaction beside the time', () => {
  it.each([[1, 'your sticker'], [2, 'their sticker'], [3, 'your picture'], [4, 'their picture'], [5, 'your big emoji'], [6, 'their big emoji']])('MSG-32: the badge on message %i (%s) does not cover the time', async (seq) => {
    startChat(root, { path: `/c/${C1}`, chats: [chat(C1, 'Minh', { lastReadSeq: 6, lastSeq: 6 })], history: { [C1]: history } });
    await vi.waitFor(() => expect(root.querySelector(`[data-msg="id${seq}"] .chip`)).not.toBeNull());
    await settle();
    const row = root.querySelector(`[data-msg="id${seq}"]`)!;
    expect(row.querySelector('.ts')!.getBoundingClientRect().height).toBeGreaterThan(0);
    expect(touches(row.querySelector('.chip')!, row.querySelector('.ts')!)).toBe(false);
  });
});
