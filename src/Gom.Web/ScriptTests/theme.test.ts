import { beforeEach, describe, expect, it } from 'vitest';
import { LIFT_DEFAULT, LIFT_MAX, LIFT_MIN, PALETTES, applyBlack, applyLift, storedLift, applyPalette, applyScheme, chooseScheme, chosenScheme, isPalette, storedBlack, storedPalette, syncThemeColor } from '../Scripts/theme.js';

describe('applyScheme', () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark">';
    localStorage.clear();
  });

  it('SET-5: writes the meta and the storage for an override', () => {
    applyScheme('dark');
    expect(document.querySelector('meta[name="color-scheme"]')!.getAttribute('content')).toBe('dark');
    expect(localStorage.getItem('color-scheme')).toBe('dark');
  });

  it('SET-5: goes back to "light dark" and clears the storage for null', () => {
    applyScheme('dark');
    applyScheme(null);
    expect(document.querySelector('meta[name="color-scheme"]')!.getAttribute('content')).toBe('light dark');
    expect(localStorage.getItem('color-scheme')).toBeNull();
  });

  it('SET-5: still applies the scheme when storage is blocked', () => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException('blocked'); };
    try {
      applyScheme('dark');
      expect(document.querySelector('meta[name="color-scheme"]')!.getAttribute('content')).toBe('dark');
    } finally { Storage.prototype.setItem = real; }
  });
});

describe('the three-way choice', () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="color-scheme" content="light dark">';
    localStorage.clear();
  });

  it('SET-5: says "system" until light or dark is chosen', () => {
    expect(chosenScheme()).toBe('system');
    chooseScheme('dark');
    expect(chosenScheme()).toBe('dark');
    chooseScheme('light');
    expect(chosenScheme()).toBe('light');
  });

  it('SET-5: goes back to following the system, forgetting the stored choice', () => {
    chooseScheme('dark');
    chooseScheme('system');
    expect(chosenScheme()).toBe('system');
    expect(localStorage.getItem('color-scheme')).toBeNull();
    expect(document.querySelector('meta[name="color-scheme"]')!.getAttribute('content')).toBe('light dark');
  });
});

describe('the person\'s colour', () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="theme-color" content="#3F6B57">';
    delete document.documentElement.dataset['palette'];
    localStorage.clear();
  });

  it('SET-4: is Ngọc until one is chosen, marks the page with any other, and remembers it for the next page', () => {
    expect(storedPalette()).toBe('ngoc');
    applyPalette('man');
    expect(document.documentElement.dataset['palette']).toBe('man');
    expect(storedPalette()).toBe('man');
    applyPalette('ngoc');
    expect(document.documentElement.dataset['palette']).toBeUndefined();
    expect(storedPalette()).toBe('ngoc');
  });

  // no requirement: layout and look, from design/design-notes.md
  it('gives the browser\'s bar the colour the stylesheet resolves', () => {
    document.documentElement.style.setProperty('--btn', '#A34867');
    try {
      syncThemeColor();
      expect(document.querySelector('meta[name="theme-color"]')!.getAttribute('content')).toBe('#A34867');
    } finally { document.documentElement.style.removeProperty('--btn'); }
  });

  it('SET-4: ignores a stored code it does not know', () => {
    localStorage.setItem('gom-palette', 'neon');
    expect(storedPalette()).toBe('ngoc');
    expect(isPalette('neon')).toBe(false);
    expect(PALETTES).toHaveLength(5);
  });
});

describe('pure black', () => {
  beforeEach(() => { localStorage.clear(); delete document.documentElement.dataset['black']; });

  it('SET-5: is off until turned on, marks the page while on, and is remembered on this device only', () => {
    expect(storedBlack()).toBe(false);
    applyBlack(true);
    expect(document.documentElement.hasAttribute('data-black')).toBe(true);
    expect(storedBlack()).toBe(true);
    applyBlack(false);
    expect(document.documentElement.hasAttribute('data-black')).toBe(false);
    expect(localStorage.getItem('gom-black')).toBeNull();
  });
});

describe('dark depth (the slider)', () => {
  beforeEach(() => { localStorage.clear(); document.documentElement.style.removeProperty('--lift'); });

  it('SET-5: is the default until one is chosen, and the chosen one is kept inside the range', () => {
    expect(storedLift()).toBe(LIFT_DEFAULT);
    applyLift(55);
    expect(storedLift()).toBe(55);
    expect(document.documentElement.style.getPropertyValue('--lift')).toBe('55%');
    applyLift(5);
    expect(storedLift()).toBe(LIFT_MIN);
    applyLift(900);
    expect(storedLift()).toBe(LIFT_MAX);
    localStorage.setItem('gom-dark-lift', 'abc');
    expect(storedLift()).toBe(LIFT_DEFAULT);
  });

  it('SET-5: can be drawn without being kept (while the slider is dragged)', () => {
    applyLift(60, false);
    expect(document.documentElement.style.getPropertyValue('--lift')).toBe('60%');
    expect(localStorage.getItem('gom-dark-lift')).toBeNull();
  });
});
