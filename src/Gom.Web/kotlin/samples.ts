// Kotlin unit tests that compare the generated words with the TypeScript they were made from: the pages' own functions are run
// here with sample arguments, and the app's must give the same.
import type { Parameter, Table, Value } from './words.js';
import { file, name, quoted } from './write.js';

/** Chosen to reach each side of the conditions in the words: one and many, past 99, and whole and broken minutes, hours and days. */
const SAMPLES: Record<Parameter['type'], ReadonlyArray<string | number | boolean | null | undefined>> = {
  Int: [0, 1, 2, 3, 90, 99, 100, 1800, 3600, 5400, 7200, 86400, 172800, 604800, 1209600],
  Boolean: [false, true],
  String: ['Mai', ' Minh $1 ', ''],
  'String?': [null, 'Mai'],
  optional: [undefined, 'Mai'],
};
/** Assertions in one method: a JVM method holds only so much. */
const PER_METHOD = 40;

const literal = (value: unknown): string => (typeof value === 'string' ? quoted(value) : String(value ?? null));
const list = (items: readonly unknown[]): string => `listOf(${items.map((i) => (Array.isArray(i) ? list(i) : literal(i))).join(', ')})`;

/** Every parameter given the same sample in turn (so that equal small numbers meet), and then each a different one. */
function rows(params: readonly Parameter[]): Array<Array<unknown>> {
  if (params.length === 0) return [[]];
  const length = Math.max(...params.map((p) => SAMPLES[p.type].length));
  const all = [0, 1].flatMap((step) => Array.from({ length }, (_, i) => params.map((p, j) => SAMPLES[p.type][(i + step * j) % SAMPLES[p.type].length])));
  return [...new Map(all.map((row) => [row.map(literal).join(','), row])).values()];
}

function assertions(value: Value, real: unknown, path: string): string[] {
  switch (value.kind) {
    case 'text': return [`assertEquals(${literal(real)}, ${path})`];
    case 'list': return [`assertEquals(${list(real as string[])}, ${path})`];
    case 'records': {
      const items = real as Array<Record<string, unknown>>;
      return [`assertEquals(${list(items.map((item) => value.fields.map(([field]) => item[field])))}, ${path}.map { listOf(${value.fields.map(([field]) => `it.${name(field)}`).join(', ')}) })`];
    }
    case 'function':
      return rows(value.params).map((row) => `assertEquals(${literal((real as (...args: unknown[]) => string)(...row))}, ${path}(${row.map(literal).join(', ')}))`);
    case 'section':
      return value.entries.flatMap(([key, inner]) => assertions(inner, (real as Record<string, unknown>)[key], `${path}.${name(key)}`));
  }
}

export function kotlinSamples(language: 'vi' | 'en', model: Table, real: object): string {
  const object = language === 'vi' ? 'ViWords' : 'EnWords';
  const all = assertions(model.words, real, object);
  const methods = Array.from({ length: Math.ceil(all.length / PER_METHOD) }, (_, i) => all.slice(i * PER_METHOD, (i + 1) * PER_METHOD));
  return file(`Scripts/strings/${language}.ts`, [
    'import org.junit.Assert.assertEquals',
    'import org.junit.Test',
    '',
    `class ${object}SamplesTest {`,
    '    @Test',
    '    fun theSameWordsAsThePages() {',
    ...methods.map((_, i) => `        part${i}()`),
    '    }',
    ...methods.map((lines, i) => `\n    private fun part${i}() {\n${lines.map((l) => `        ${l}`).join('\n')}\n    }`),
    '}',
    '',
  ].join('\n'));
}
