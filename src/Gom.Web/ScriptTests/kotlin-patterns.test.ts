// no requirements in this file: that the app's copy of the chat backgrounds is read from the pages' files as they draw them
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { kotlinPatterns, readPattern } from '../kotlin/patterns.js';
import { PATTERNS } from '../Scripts/theme.js';

const svg = (body: string): string => `<svg viewBox="0 0 10 10" fill="none" stroke="#000" stroke-width="2">${body}</svg>`;

describe('the chat backgrounds for the app', () => {
  it('reads every file of a pattern', () => {
    const files = Object.fromEntries(PATTERNS.filter((p) => p !== 'plain')
      .map((p) => [p, readFileSync(`wwwroot/patterns/${p}.svg`, 'utf8')]));
    const written = kotlinPatterns(files);
    for (const p of Object.keys(files)) expect(written).toContain(`"${p}" to PatternTile(`);
  });

  it('gives a shape what it inherits and where its transforms put it', () => {
    const [shape] = readPattern(svg('<g transform="translate(3 4) scale(2)"><circle cx="0" cy="0" r="1"/></g>')).shapes;
    expect(shape).toEqual({ path: 'M-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z', matrix: [2, 0, 0, 2, 3, 4], fill: false, stroke: 4 });
  });

  it('keeps the width of a line that is not to scale, and draws what is used', () => {
    const shapes = readPattern(svg('<defs><g id="m"><path vector-effect="non-scaling-stroke" d="M0 0L1 1"/></g></defs>'
      + '<use href="#m" transform="scale(3)"/>')).shapes;
    expect(shapes).toEqual([{ path: 'M0 0L1 1', matrix: [3, 0, 0, 3, 0, 0], fill: false, stroke: 2 }]);
  });

  it('stops at anything it does not know', () => {
    expect(() => readPattern(svg('<rect x="0"/>'))).toThrow('rect');
    expect(() => readPattern(svg('<path d="M0 0" opacity="0.5"/>'))).toThrow('opacity');
    expect(() => readPattern(svg('<path d="M0 0" transform="skewX(3)"/>'))).toThrow('skewX');
  });
});
