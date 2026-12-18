import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { Kept } from '../Scripts/view/kept.js';
import { staleParts } from './stale-rows.js';

/** A part whose words come from `shown`, kept until `inputs` change. */
const show = (root: HTMLElement, inputs: readonly unknown[], shown: () => string): void =>
  render(<Kept inputs={inputs} draw={() => <p>{shown()}</p>} />, root);

describe('a part kept until what it shows changes', () => {
  // no requirement: how the pages save drawing again
  it('is drawn again only when one of its inputs is another value', () => {
    const root = document.createElement('div');
    let words = 'một';
    const message = {};
    show(root, [message, false], () => words);

    words = 'hai';
    show(root, [message, false], () => words);
    expect(root.textContent).toBe('một');
    expect(staleParts.splice(0)).toHaveLength(1);   // left so on purpose; see the next test

    show(root, [message, true], () => words);
    expect(root.textContent).toBe('hai');
  });

  // no requirement: the check the other tests run under, which fails one that leaves a row showing something old
  it('is reported when it is left as it was although it would now show something else', () => {
    const root = document.createElement('div');
    let star = '';
    show(root, ['một'], () => `một${star}`);
    show(root, ['một'], () => `một${star}`);
    expect(staleParts).toEqual([]);

    star = '*';   // shown, and in no input
    show(root, ['một'], () => `một${star}`);

    expect(staleParts.splice(0)).toHaveLength(1);
  });
});
