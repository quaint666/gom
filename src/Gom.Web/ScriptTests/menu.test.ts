import { describe, expect, it, vi } from 'vitest';
import { forgetHold, openedByHold, placeMenu } from '../Scripts/menu.js';

/** A drawn menu of the given height (jsdom draws nothing, so its height is set by hand). */
const menuOf = (height: number) => {
  const pop = document.createElement('div');
  Object.defineProperty(pop, 'offsetHeight', { value: height });
  return pop;
};

describe('a row menu\'s place', () => {
  it('CON-5: opens where it was asked for when it fits', () => {
    const pop = menuOf(120);
    placeMenu(pop, { x: 300.4, y: 150.6 });
    expect(pop.style.getPropertyValue('--x')).toBe('300px');
    expect(pop.style.getPropertyValue('--y')).toBe('151px');
  });

  it('CON-5: moves up just enough to stay on the screen when opened low down', () => {
    const pop = menuOf(120);
    placeMenu(pop, { x: 10, y: innerHeight - 20 });
    expect(pop.style.getPropertyValue('--y')).toBe(`${innerHeight - 120 - 8}px`);
  });

  it('CON-5: never goes above the top, even when taller than the screen', () => {
    const pop = menuOf(innerHeight + 100);
    placeMenu(pop, { x: 10, y: 40 });
    expect(pop.style.getPropertyValue('--y')).toBe('8px');
  });

  it('CON-5: is left alone with nowhere asked for (a phone\'s sheet)', () => {
    const pop = menuOf(120);
    placeMenu(pop, undefined);
    expect(pop.style.getPropertyValue('--y')).toBe('');
  });
});

describe('a held finger\'s menu', () => {
  const touch = (type: string) => document.dispatchEvent(Object.assign(new Event(type), { pointerType: 'touch' }));

  // no requirement: layout and look, from design/design-notes.md
  it('buzzes briefly as it opens, and only for a finger', () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    forgetHold();
    openedByHold();
    expect(vibrate).not.toHaveBeenCalled();
    touch('pointerdown');
    openedByHold();
    expect(vibrate).toHaveBeenCalledWith(10);
    touch('pointerup');
    forgetHold();
  });
});
