import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { LANGUAGES, type Language } from '../Scripts/say.js';
import { LanguageChoice } from '../Scripts/view/ui.js';

let root: HTMLElement;
beforeEach(() => { root = document.createElement('div'); document.body.replaceChildren(root); localStorage.setItem('gom-language', 'vi'); });
afterEach(() => { localStorage.setItem('gom-language', 'vi'); });

const names = (el: ParentNode) => [...el.querySelectorAll('.seg-opt span')].map((e) => e.textContent);

describe('the language choice before sign-in', () => {
  it('ACC-14: is the Settings switch with every language in the list, the current one chosen', () => {
    render(<LanguageChoice />, root);
    expect(root.querySelector('[data-language-choice] .seg[role="radiogroup"]')).not.toBeNull();
    expect(names(root)).toEqual(LANGUAGES.map(([, name]) => name));
    expect(root.querySelector<HTMLInputElement>('input:checked')!.closest('label')!.textContent).toContain('Tiếng Việt');
  });

  it('ACC-14: stays a switch for three languages and becomes the picker (a sheet with a search box) for more, so a new language is a new entry and not a new design', () => {
    const three: Array<readonly [Language, string]> = [...LANGUAGES, ['vi', 'Third']];
    render(<LanguageChoice languages={three} />, root);
    expect(root.querySelector('.seg')).not.toBeNull();
    expect(root.querySelector('[data-picker]')).toBeNull();
    const four: Array<readonly [Language, string]> = [...three, ['en', 'Fourth']];
    render(<LanguageChoice languages={four} />, root);
    expect(root.querySelector('.seg')).toBeNull();
    expect(root.querySelector('[data-picker="door-language"] dialog')).not.toBeNull();
  });

  it('ACC-14: tells what was chosen when the other language is tapped', () => {
    const onChange = vi.fn();
    render(<LanguageChoice onChange={onChange} />, root);
    const en = [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((i) => i.closest('label')!.textContent!.includes('English'))!;
    en.checked = true;
    en.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith('en');
  });

  it('ACC-14: remembers the choice on this device (the key the pages read) and loads the page again, and does nothing for the language it already has', () => {
    const reload = vi.fn();
    render(<LanguageChoice reload={reload} />, root);
    const radios = [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    const own = radios.find((i) => i.closest('label')!.textContent!.includes('Tiếng Việt'))!;
    own.dispatchEvent(new Event('change', { bubbles: true }));
    expect(reload).not.toHaveBeenCalled();   // the page already has it
    const en = radios.find((i) => i.closest('label')!.textContent!.includes('English'))!;
    en.checked = true;
    en.dispatchEvent(new Event('change', { bubbles: true }));
    expect(localStorage.getItem('gom-language')).toBe('en');
    expect(reload).toHaveBeenCalledOnce();
  });
});
