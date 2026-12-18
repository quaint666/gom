import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { Kept } from '../Scripts/view/kept.js';

describe('a part kept until what it shows changes', () => {
  // no requirement: how the pages save drawing again
  it('is drawn again only when one of its inputs is another value', () => {
    const root = document.createElement('div');
    let drawn = 0;
    const message = { words: 'một' };
    const show = (inputs: readonly unknown[]): void => render(<Kept inputs={inputs} draw={() => { drawn++; return <p>{(inputs[0] as typeof message).words}</p>; }} />, root);

    show([message, false]);
    show([message, false]);
    expect(drawn).toBe(1);

    show([message, true]);
    expect(drawn).toBe(2);

    show([{ words: 'hai' }, true]);
    expect(drawn).toBe(3);
    expect(root.textContent).toBe('hai');
  });
});
