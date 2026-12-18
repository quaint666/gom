import { render } from 'preact';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { beforeEach, describe, expect, it } from 'vitest';
import { mountView } from '../Scripts/view/mount.js';

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });

describe('Preact in the tests draws the moment after the change', () => {
  const Counter = () => {
    const [n, setN] = useState(0);
    const [seen, setSeen] = useState('');
    useLayoutEffect(() => { setSeen(`layout ${n}`); }, [n]);
    return <button type="button" data-seen={seen} onClick={() => setN(n + 1)}>{n}</button>;
  };

  // no requirement: how the tests themselves draw, not what Gom does
  it('draws a click at once, and its layout effect too', () => {
    mountView(root, <Counter />);
    const button = root.querySelector('button')!;
    button.click();
    expect(button.textContent).toBe('1');
    expect(button.dataset['seen']).toBe('layout 1');
  });

  // no requirement: how the tests themselves draw, not what Gom does
  it('runs a plain effect before the next line too', () => {
    const Effect = () => {
      const [on, setOn] = useState(false);
      useEffect(() => { document.body.dataset['effect'] = String(on); }, [on]);
      return <button type="button" onClick={() => setOn(true)}>x</button>;
    };
    mountView(root, <Effect />);
    expect(document.body.dataset['effect']).toBe('false');
    root.querySelector('button')!.click();
    expect(document.body.dataset['effect']).toBe('true');
  });

  // no requirement: how the tests themselves draw, not what Gom does
  it('mounting a view again replaces the old one', () => {
    mountView(root, <p>one</p>);
    mountView(root, <p>two</p>);
    expect(root.textContent).toBe('two');
  });
});

describe('what Preact keeps between two drawings', () => {
  it('ACC-11: sign-in draws each step new: nothing typed or focused on one step stays on the other', async () => {
    const { mountSignIn } = await import('../Scripts/pages/signin.js');
    const { fakeApi, fill, ok, fail } = await import('./helpers.js');
    const { vi } = await import('vitest');
    const signIn = vi.fn().mockResolvedValueOnce(fail('code_required', 401)).mockResolvedValueOnce(ok({}));
    mountSignIn(root, fakeApi({ signIn }), vi.fn());
    const first = root.querySelector('form')!;
    fill(root, 'input[name="gomId"]', 'me');
    fill(root, 'input[type="password"]', 'matkhau-dai-123');
    first.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = root.querySelector('form')!;
    expect(second).not.toBe(first);
    expect(root.querySelector('input[name="gomId"]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-code-back]')!.click();
    expect(root.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe('');
  });

  // no requirement: how the page redraws
  it('the group form keeps the focus on a friend when the list is filtered above them', async () => {
    const { mountNewGroup } = await import('../Scripts/pages/newgroup.js');
    const { fakeApi, fill, flush, ok } = await import('./helpers.js');
    const { vi } = await import('vitest');
    const friends = vi.fn(async () => ok({ friends: [{ gomId: 'an', displayName: 'An' }, { gomId: 'bo', displayName: 'Bo' }] }));
    mountNewGroup(root, fakeApi({ me: vi.fn(async () => ok({})), friends }), vi.fn());
    await flush();
    const bo = root.querySelector<HTMLInputElement>('input[value="bo"]')!;
    bo.focus();
    fill(root, 'input[name="find"]', 'bo');
    expect(root.querySelectorAll('.pick')).toHaveLength(1);
    expect(document.activeElement).toBe(bo);
    expect(root.querySelector('input[value="bo"]')).toBe(bo);
  });

  it('ACC-15: an ID field is made with its spelling and correction off as attributes, which a word like "off" needs', async () => {
    const { IdField } = await import('../Scripts/view/ui.js');
    render(<IdField value="" enterkeyhint="next" onInput={() => undefined} />, root);
    const id = root.querySelector('#gom-id')!;
    expect(id.getAttribute('spellcheck')).toBe('false');
    expect(id.getAttribute('autocorrect')).toBe('off');
    expect(id.getAttribute('autocapitalize')).toBe('none');
  });
});
