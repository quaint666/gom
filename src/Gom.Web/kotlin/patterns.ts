// The chat backgrounds of wwwroot/patterns as Kotlin, so that the app draws the same tiles: there is no SVG reader on Android.
// It reads only the forms those files use; anything else stops the build, so that no line of a drawing is silently lost.
import { PATTERNS } from '../Scripts/theme.js';
import { file, quoted } from './write.js';

/** SVG's matrix(a b c d e f): x' = a x + c y + e, y' = b x + d y + f. */
type Matrix = readonly [number, number, number, number, number, number];
interface Element { tag: string; attributes: Map<string, string>; children: Element[] }
interface Shape { path: string; matrix: Matrix; fill: boolean; stroke: number }
interface Paint { fill: string; stroke: string; width: number }

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const KNOWN: Record<string, readonly string[]> = {
  svg: ['xmlns', 'width', 'height', 'viewBox', 'fill', 'stroke', 'stroke-width', 'stroke-linejoin', 'stroke-linecap'],
  defs: [],
  g: ['id', 'transform', 'fill', 'stroke', 'stroke-width'],
  use: ['href', 'transform'],
  path: ['d', 'transform', 'fill', 'stroke', 'stroke-width', 'vector-effect'],
  circle: ['cx', 'cy', 'r', 'transform', 'fill', 'stroke', 'stroke-width', 'vector-effect'],
  ellipse: ['cx', 'cy', 'rx', 'ry', 'transform', 'fill', 'stroke', 'stroke-width', 'vector-effect'],
};

function parse(svg: string): Element {
  const top: Element = { tag: '', attributes: new Map(), children: [] };
  const open = [top];
  const tag = /<(\/?)([a-z]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g;
  let at = 0;
  for (const found of svg.matchAll(tag)) {
    if (svg.slice(at, found.index).trim() !== '') throw new Error(`Patterns: cannot read ${svg.slice(at, found.index).trim().slice(0, 60)}`);
    at = found.index + found[0].length;
    const [, closing, name, attributes, empty] = found as unknown as [string, string, string, string, string];
    if (closing !== '') { open.pop(); continue; }
    const element: Element = { tag: name, attributes: new Map([...attributes.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!])), children: [] };
    const known = KNOWN[name];
    if (known === undefined) throw new Error(`Patterns: an element it does not know: ${name}`);
    const unknown = [...element.attributes.keys()].find((a) => !known.includes(a));
    if (unknown !== undefined) throw new Error(`Patterns: ${name} has an attribute it does not know: ${unknown}`);
    open.at(-1)!.children.push(element);
    if (empty === '') open.push(element);
  }
  const root = top.children[0];
  if (svg.slice(at).trim() !== '' || root?.tag !== 'svg') throw new Error('Patterns: not an svg');
  return root;
}

const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

function transform(text: string): Matrix {
  let matrix = IDENTITY;
  if (text.replace(/(translate|rotate|scale)\([^)]*\)/g, '').trim() !== '') throw new Error(`Patterns: a transform it does not know: ${text}`);
  for (const [, kind, list] of text.matchAll(/(translate|rotate|scale)\(([^)]*)\)/g)) {
    const [a = 0, b, c] = list!.trim().split(/[\s,]+/).map(Number);
    if (kind === 'translate') matrix = times(matrix, [1, 0, 0, 1, a, b ?? 0]);
    else if (kind === 'scale') matrix = times(matrix, [a, 0, 0, b ?? a, 0, 0]);
    else {
      const angle = a * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle), x = b ?? 0, y = c ?? 0;
      matrix = times(matrix, [cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y]);
    }
  }
  return matrix;
}

const oval = (cx: number, cy: number, rx: number, ry: number): string =>
  `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;

/** The shapes of one tile, each with what it inherits, in drawing order; and the tile's side. */
export function readPattern(svg: string): { size: number; shapes: Shape[] } {
  const root = parse(svg);
  const box = (root.attributes.get('viewBox') ?? '').split(' ').map(Number);
  if (box.length !== 4 || box[0] !== 0 || box[1] !== 0 || box[2] !== box[3]) throw new Error('Patterns: a tile is a square at 0 0');
  const defined = new Map<string, Element>();
  const shapes: Shape[] = [];
  const draw = (element: Element, matrix: Matrix, inherited: Paint): void => {
    const get = (name: string): string | undefined => element.attributes.get(name);
    const number = (name: string): number => Number(get(name) ?? 0);
    const paint: Paint = { fill: get('fill') ?? inherited.fill, stroke: get('stroke') ?? inherited.stroke, width: Number(get('stroke-width') ?? inherited.width) };
    const own = times(matrix, transform(get('transform') ?? ''));
    if (element.tag === 'defs') { for (const child of element.children) defined.set(child.attributes.get('id') ?? '', child); return; }
    if (element.tag === 'use') {
      const used = defined.get((get('href') ?? '').slice(1));
      if (used === undefined) throw new Error(`Patterns: nothing is called ${get('href')}`);
      draw(used, own, paint);
      return;
    }
    if (element.tag === 'svg' || element.tag === 'g') { for (const child of element.children) draw(child, own, paint); return; }
    const path = element.tag === 'path' ? get('d') ?? ''
      : element.tag === 'circle' ? oval(number('cx'), number('cy'), number('r'), number('r')) : oval(number('cx'), number('cy'), number('rx'), number('ry'));
    // A line that keeps its width is not scaled with its shape.
    const scale = get('vector-effect') === 'non-scaling-stroke' ? 1 : Math.sqrt(Math.abs(own[0] * own[3] - own[1] * own[2]));
    shapes.push({ path, matrix: own, fill: paint.fill !== 'none', stroke: paint.stroke === 'none' ? 0 : paint.width * scale });
  };
  // SVG's own defaults: filled black, no line, one unit wide.
  draw(root, IDENTITY, { fill: '#000', stroke: 'none', width: 1 });
  return { size: box[2]!, shapes };
}

const float = (value: number): string => `${Math.round(value * 10000) / 10000 + 0}f`;

/** `svgs`: the text of each pattern's file, by its code. "plain" has none. */
export function kotlinPatterns(svgs: Record<string, string>): string {
  const tiles = PATTERNS.filter((code) => code !== 'plain').map((code) => {
    const svg = svgs[code];
    if (svg === undefined) throw new Error(`Patterns: no file for ${code}`);
    return [code, readPattern(svg)] as const;
  });
  return file('wwwroot/patterns', [
    '/** One shape of a tile: SVG path data, then where it goes (an Android matrix). [stroke] is its line width, 0 for none. */',
    'class Shape(val path: String, val matrix: FloatArray, val fill: Boolean, val stroke: Float)',
    '',
    '/** A square tile of a chat background, [size] units (CSS pixels) a side. It is drawn in one colour. */',
    'class PatternTile(val size: Float, val shapes: List<Shape>)',
    '',
    'object Patterns {',
    '    val tiles: Map<String, PatternTile> by lazy {',
    '        mapOf(',
    ...tiles.map(([code, tile]) => `            ${quoted(code)} to PatternTile(${float(tile.size)}, ${code}()),`),
    '        )',
    '    }',
    ...tiles.flatMap(([code, tile]) => [
      '',
      `    private fun ${code}() = listOf(`,
      ...tile.shapes.map((s) => {
        const [a, b, c, d, e, f] = s.matrix;
        return `        Shape(${quoted(s.path)}, floatArrayOf(${[a, c, e, b, d, f, 0, 0, 1].map(float).join(', ')}), ${s.fill}, ${float(s.stroke)}),`;
      }),
      '    )',
    ]),
    '}',
    '',
  ].join('\n'));
}
