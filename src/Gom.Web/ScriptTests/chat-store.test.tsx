import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { createPageState, createThread } from '../Scripts/chat/store.js';

/** Draws what `read` says in a part of its own, which nothing but the store asks to draw again. */
function follow(read: () => string): HTMLElement {
  const root = document.createElement('div');
  const Part = () => <p>{read()}</p>;
  render(<Part />, root);
  return root;
}

describe('chat: what the page keeps', () => {
  // no requirement: how the page keeps its state (a part that reads a value is drawn again when it changes)
  it('draws again a part that read a value of a conversation, and leaves the other values alone', () => {
    const t = createThread('nháp');
    let drawn = 0;
    const root = follow(() => { drawn++; return t.draft; });
    expect(root.textContent).toBe('nháp');

    t.below = 3;
    expect(drawn).toBe(1);

    t.draft = 'đã gõ thêm';
    expect(root.textContent).toBe('đã gõ thêm');
    expect(drawn).toBe(2);
  });

  // no requirement: how the page keeps its state
  it('draws again a part that read a value of the page', () => {
    const state = createPageState({ openId: null, infoOpen: false });
    const root = follow(() => state.notice);
    state.notice = 'đã sao chép';
    expect(root.textContent).toBe('đã sao chép');
  });
});
