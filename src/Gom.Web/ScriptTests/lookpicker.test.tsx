import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LookPicker, type LookPickerProps, type LookTab } from '../Scripts/view/lookpicker.js';
import { PALETTES, PATTERNS } from '../Scripts/theme.js';
import { say } from '../Scripts/say.js';

const box = document.createElement('div');
afterEach(() => { render(null, box); localStorage.clear(); });

function draw(over: Partial<LookPickerProps> = {}) {
  const o: LookPickerProps = { tab: 'colour', onTab: vi.fn(), palette: 'ngoc', pattern: 'plain', each: false, onPalette: vi.fn(), onPattern: vi.fn(), ...over };
  render(<LookPicker {...o} />, box);
  return o;
}
const values = (selector: string) => [...box.querySelectorAll<HTMLInputElement>(`${selector} input`)].map((i) => i.value);

describe('the colour and background picker', () => {
  it('SET-4: shows one group at a time: the five pairs, or the backgrounds', () => {
    draw({ tab: 'colour' });
    expect(values('[data-look-colours]')).toEqual([...PALETTES]);
    expect(box.querySelector('[data-look-patterns]')).toBeNull();
    draw({ tab: 'pattern' });
    expect(values('[data-look-patterns]')).toEqual([...PATTERNS]);
    expect(box.querySelectorAll('[role="tab"]')).toHaveLength(2);
    expect(box.querySelector('[role="tab"][aria-selected="true"]')!.getAttribute('data-look-tab')).toBe('pattern');
  });

  it('SET-7: offers "each person\'s own" first in a conversation\'s look only', () => {
    draw({ tab: 'colour', each: true, palette: null });
    expect(values('[data-look-colours]')[0]).toBe('');
    expect(box.querySelector<HTMLInputElement>('[data-look-colours] input[value=""]')!.checked).toBe(true);
    draw({ tab: 'pattern', each: true, pattern: null });
    expect(values('[data-look-patterns]')[0]).toBe('');
    draw({ tab: 'colour', each: false });
    expect(values('[data-look-colours]')).not.toContain('');
  });

  it('SET-7: does not say "only you see this" under a conversation\'s look, which may be for everyone', () => {
    draw({ each: true, palette: null });
    expect(box.textContent).not.toContain(say.settings.paletteNote);
    draw({ each: true, tab: 'pattern', pattern: null });
    expect(box.textContent).not.toContain(say.settings.patternNote);
    draw({ each: false });
    expect(box.textContent).toContain(say.settings.paletteNote);
  });

  it('SET-4: draws the choice in a preview and names it in a caption, but not on the dots and tiles', () => {
    draw({ tab: 'colour', palette: 'man', pattern: 'nonla' });
    const preview = box.querySelector('[data-look-preview]')!;
    expect(preview.getAttribute('data-palette')).toBe('man');
    expect(preview.querySelector('.backdrop')!.getAttribute('data-pattern')).toBe('nonla');
    expect(box.querySelector('[data-look-caption]')!.textContent).toBe('Mận · Nón lá');
    // every name is there for a screen reader, hidden from the eye
    const labels = [...box.querySelectorAll('[data-look-colours] label')];
    expect(labels.every((l) => l.querySelector('.sr-only') !== null && l.querySelectorAll('span:not(.sr-only):not(.dot)').length === 0)).toBe(true);
  });

  it('SET-4: shows what this device last heard of when nothing is chosen, and tells the page what is chosen or which tab is wanted', () => {
    localStorage.setItem('gom-palette', 'la');
    localStorage.setItem('gom-pattern', 'drum');
    const o = draw({ tab: 'pattern', each: true, palette: null, pattern: null });
    expect(box.querySelector('[data-look-preview]')!.getAttribute('data-palette')).toBe('la');
    expect(box.querySelector('[data-look-preview] .backdrop')!.getAttribute('data-pattern')).toBe('drum');
    const nonla = box.querySelector<HTMLInputElement>('[data-look-patterns] input[value="nonla"]')!;
    nonla.checked = true; nonla.dispatchEvent(new Event('change'));
    expect(o.onPattern).toHaveBeenCalledWith('nonla');
    box.querySelector<HTMLButtonElement>('[data-look-tab="colour"]')!.click();
    expect(o.onTab).toHaveBeenCalledWith('colour' satisfies LookTab);
    const o2 = draw({ tab: 'colour', each: true, palette: 'troi' });
    const each = box.querySelector<HTMLInputElement>('[data-look-colours] input[value=""]')!;
    each.checked = true; each.dispatchEvent(new Event('change'));
    expect(o2.onPalette).toHaveBeenCalledWith(null);
  });
});
