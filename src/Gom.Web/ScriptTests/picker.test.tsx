import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render } from 'preact';
import { Picker } from '../Scripts/view/ui.js';
import { text } from './helpers.js';

const many: [string, string][] = [['', 'Không'], ['a', 'Nhà mình'], ['b', 'Đội bóng'], ['c', 'Tổ dân phố'], ['d', 'Lớp cũ'], ['e', 'Bạn thân'], ['f', 'Công ty']];

describe('picker (a choice among many)', () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); });
  const draw = (value: string, onChange: (v: string) => void, options = many) => { render(null, root); render(<Picker id="where" label="Ở đâu" value={value} options={options} onChange={onChange} />, root); };

  it('UX-16: shows the chosen option on the row and fills it in the sheet', () => {
    draw('b', vi.fn());
    expect(text(root.querySelector('[data-picker-open]')!)).toBe('Đội bóng');
    expect(root.querySelector('[data-value="b"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-value="a"]')!.getAttribute('aria-pressed')).toBe('false');
  });

  it('UX-16: answers a press with the value, and a press on the chosen one with nothing', () => {
    const onChange = vi.fn();
    draw('b', onChange);
    root.querySelector<HTMLButtonElement>('[data-value="b"]')!.click();
    expect(onChange).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('[data-value="c"]')!.click();
    expect(onChange).toHaveBeenCalledWith('c');
  });

  it('UX-16: searches without caring for accents or capitals', () => {
    draw('', vi.fn());
    const box = root.querySelector<HTMLInputElement>('[data-picker-search]')!;
    box.value = 'DOI'; box.dispatchEvent(new Event('input', { bubbles: true }));
    const shown = [...root.querySelectorAll<HTMLElement>('.picks li')].filter((li) => !li.hidden).map((li) => text(li));
    expect(shown).toEqual(['Đội bóng']);
  });

  it('UX-16: has no search box for a short list', () => {
    draw('', vi.fn(), many.slice(0, 3));
    expect(root.querySelector('[data-picker-search]')).toBeNull();
  });
});
