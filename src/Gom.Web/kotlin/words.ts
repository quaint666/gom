// The words of Scripts/strings/vi.ts and en.ts as Kotlin: one interface, and an object for each language. A text is a value and a
// function is a function. A function may only be a single expression of the forms below; anything else stops the build, so that the
// app can never show other words than the pages.
//
//   texts and `templates`, numbers and booleans, a parameter, null and undefined
//   a ? b : c, a ?? b, === < >, + of two numbers, / (written as JavaScript writes the result)
//   a helper declared in the same file, String(n), .trim()
import { API } from 'typescript/sync';
import {
  type ArrowFunction, type Expression, type Node, type ObjectLiteralExpression, type ParameterDeclaration, type SourceFile, SyntaxKind,
} from 'typescript/ast';
import {
  isArrayLiteralExpression, isArrowFunction, isAsExpression, isBinaryExpression, isCallExpression, isConditionalExpression, isIdentifier,
  isNumericLiteral, isObjectLiteralExpression, isParenthesizedExpression, isPropertyAccessExpression, isPropertyAssignment,
  isShorthandPropertyAssignment, isStringLiteral, isTemplateExpression, isVariableStatement,
} from 'typescript/ast/is';
import { file, name, quoted } from './write.js';

export type Language = 'vi' | 'en';

/** `optional` is a parameter that may be left out: undefined in TypeScript until a test has ruled that out. */
type Type = 'String' | 'Int' | 'Boolean' | 'Fraction' | 'String?' | 'optional' | 'null';
export interface Parameter { name: string; type: 'String' | 'Int' | 'Boolean' | 'String?' | 'optional' }
interface Code { code: string; type: Type }
export type Value =
  | { kind: 'text'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'records'; fields: Array<[string, 'text' | 'list']>; rows: Array<Array<string | string[]>> }
  | { kind: 'section'; entries: Array<[string, Value]> }
  | { kind: 'function'; params: Parameter[]; body: (names: readonly string[]) => string };

const OBJECT: Record<Language, string> = { vi: 'ViWords', en: 'EnWords' };
const capital = (key: string): string => key.charAt(0).toUpperCase() + key.slice(1);

/** One language's file, read: its words, and its helpers as private functions. */
export interface Table { words: Value & { kind: 'section' }; helpers: string[] }

function read(language: Language, source: SourceFile, skip: readonly string[] = []): Table {
  const object = OBJECT[language];
  const text = source.text;
  const refuse = (node: Node, why = 'cannot translate this'): never => {
    const at = node.getStart(source);
    throw new Error(`Words: ${language}.ts:${text.slice(0, at).split('\n').length}: ${why}: ${node.getText(source).slice(0, 80)}`);
  };

  const declared = new Map<string, Expression>();
  for (const statement of source.statements) {
    if (!isVariableStatement(statement)) continue;
    for (const d of statement.declarationList.declarations) {
      if (isIdentifier(d.name) && d.initializer !== undefined) declared.set(d.name.text, d.initializer);
    }
  }
  const table = declared.get(language);
  if (table === undefined || !isObjectLiteralExpression(table)) throw new Error(`Words: ${language}.ts:1: no "export const ${language}"`);
  declared.delete(language);
  // app.ts holds both languages in one file: the other one's table is not a helper.
  declared.delete(language === 'vi' ? 'en' : 'vi');
  for (const key of skip) declared.delete(key);

  const parameter = (p: ParameterDeclaration): Parameter => {
    if (!isIdentifier(p.name) || p.initializer !== undefined || p.dotDotDotToken !== undefined) return refuse(p);
    const written = p.type?.getText(source);
    const type = p.questionToken !== undefined
      ? (written === 'string' ? 'optional' : refuse(p))
      : written === 'string' ? 'String' : written === 'number' ? 'Int' : written === 'boolean' ? 'Boolean' : written === 'string | null' ? 'String?' : refuse(p);
    return { name: p.name.text.replace(/^_+/, ''), type };
  };

  const helpers = new Map<string, Parameter[]>();
  for (const [key, value] of declared) {
    if (!isArrowFunction(value)) refuse(value, 'a helper must be a function');
    helpers.set(key, (value as ArrowFunction).parameters.map(parameter));
  }

  /** An expression as Kotlin. `scope` is what each identifier stands for. */
  function code(node: Expression, scope: ReadonlyMap<string, Code>): Code {
    const again = (n: Expression, inner = scope): Code => code(n, inner);
    /** As a `${...}` of a template. */
    const inTemplate = (n: Expression): string => {
      const value = again(n);
      if (value.type === 'optional' || value.type === 'null') refuse(n, 'it may be undefined or null here');
      return value.type === 'Fraction' ? `\${jsNumber(${value.code})}` : `\${${value.code}}`;
    };
    const literal = (s: string): string => quoted(s).slice(1, -1);

    if (isStringLiteral(node) || node.kind === SyntaxKind.NoSubstitutionTemplateLiteral) return { code: quoted((node as unknown as { text: string }).text), type: 'String' };
    if (isNumericLiteral(node)) return /^[\d_]+$/.test(node.getText(source)) ? { code: node.getText(source), type: 'Int' } : refuse(node);
    if (node.kind === SyntaxKind.TrueKeyword || node.kind === SyntaxKind.FalseKeyword) return { code: node.getText(source), type: 'Boolean' };
    if (node.kind === SyntaxKind.NullKeyword) return { code: 'null', type: 'null' };
    if (isIdentifier(node)) return node.text === 'undefined' ? { code: 'null', type: 'null' } : scope.get(node.text) ?? refuse(node, 'unknown name');
    if (isParenthesizedExpression(node)) return again(node.expression);
    if (isTemplateExpression(node)) {
      return { code: `"${literal(node.head.text)}${node.templateSpans.map((s) => inTemplate(s.expression) + literal(s.literal.text)).join('')}"`, type: 'String' };
    }
    if (isConditionalExpression(node)) {
      const condition = again(node.condition);
      if (condition.type !== 'Boolean') refuse(node.condition, 'the condition must be true or false');
      // After `x === undefined` (or null) the other branch has a text.
      let otherwise = scope;
      const test = node.condition;
      if (isBinaryExpression(test) && test.operatorToken.kind === SyntaxKind.EqualsEqualsEqualsToken && isIdentifier(test.left) && again(test.right).type === 'null') {
        const known = scope.get(test.left.text);
        if (known !== undefined) otherwise = new Map(scope).set(test.left.text, { ...known, type: 'String' });
      }
      const yes = again(node.whenTrue), no = again(node.whenFalse, otherwise);
      if (yes.type !== no.type) refuse(node, 'the two sides differ in type');
      return { code: `(if (${condition.code}) ${yes.code} else ${no.code})`, type: yes.type };
    }
    if (isBinaryExpression(node)) {
      const left = again(node.left), right = again(node.right);
      const numbers = (): void => { if (left.type !== 'Int' || right.type !== 'Int') refuse(node, 'only whole numbers'); };
      switch (node.operatorToken.kind) {
        case SyntaxKind.EqualsEqualsEqualsToken:
          if (left.type !== right.type && right.type !== 'null') refuse(node, 'the two sides differ in type');
          return { code: `${left.code} == ${right.code}`, type: 'Boolean' };
        case SyntaxKind.LessThanToken: numbers(); return { code: `${left.code} < ${right.code}`, type: 'Boolean' };
        case SyntaxKind.GreaterThanToken: numbers(); return { code: `${left.code} > ${right.code}`, type: 'Boolean' };
        case SyntaxKind.PlusToken: numbers(); return { code: `(${left.code} + ${right.code})`, type: 'Int' };
        case SyntaxKind.SlashToken: numbers(); return { code: `${left.code}.toDouble() / ${right.code}`, type: 'Fraction' };
        case SyntaxKind.QuestionQuestionToken:
          if ((left.type !== 'String?' && left.type !== 'optional') || right.type !== 'String') refuse(node);
          return { code: `(${left.code} ?: ${right.code})`, type: 'String' };
        default: return refuse(node, 'unknown operator');
      }
    }
    if (isCallExpression(node)) {
      const called = node.expression;
      if (isPropertyAccessExpression(called) && called.name.getText(source) === 'trim' && node.arguments.length === 0) {
        const value = again(called.expression);
        return value.type === 'String' ? { code: `${value.code}.trim()`, type: 'String' } : refuse(node);
      }
      if (!isIdentifier(called)) return refuse(node, 'unknown call');
      const args = node.arguments.map((a) => again(a));
      if (called.text === 'String' && args.length === 1) {
        const [value] = args as [Code];
        if (value.type === 'Int') return { code: `${value.code}.toString()`, type: 'String' };
        return value.type === 'Fraction' ? { code: `jsNumber(${value.code})`, type: 'String' } : refuse(node);
      }
      const params = helpers.get(called.text) ?? refuse(node, 'unknown helper');
      if (args.length !== params.length || args.some((a, i) => a.type !== params[i]!.type)) refuse(node, 'the arguments do not fit');
      return { code: `${object}.${called.text}(${args.map((a) => a.code).join(', ')})`, type: 'String' };
    }
    return refuse(node);
  }

  /** A function's body with its parameters called `names`. */
  const body = (arrow: ArrowFunction, params: Parameter[]) => (names: readonly string[]): string => {
    const scope = new Map<string, Code>(arrow.parameters.map((p, i) => [(p.name as { text: string }).text, { code: name(names[i]!), type: params[i]!.type }]));
    const result = code(arrow.body as Expression, scope);
    return result.type === 'String' ? result.code : refuse(arrow, 'a function must give a text');
  };
  const functionOf = (arrow: ArrowFunction): Value => {
    if (arrow.body.kind === SyntaxKind.Block) refuse(arrow, 'only a single expression');
    const params = arrow.parameters.map(parameter);
    return { kind: 'function', params, body: body(arrow, params) };
  };

  const textOf = (node: Expression): string => (isStringLiteral(node) ? node.text : refuse(node, 'only a text here'));
  const listOf = (node: Expression): string[] => (isArrayLiteralExpression(node) ? node.elements.map(textOf) : refuse(node, 'only a list of texts here'));

  function records(items: readonly Expression[], at: Node): Value {
    const fields: Array<[string, 'text' | 'list']> = [];
    const rows = items.map((item, row) => {
      if (!isObjectLiteralExpression(item)) return refuse(item, 'a list holds texts, or records');
      const entries = section(item).entries;
      const kinds = entries.map(([key, value]): [string, 'text' | 'list'] => [key, value.kind === 'text' || value.kind === 'list' ? value.kind : refuse(item)]);
      if (row === 0) fields.push(...kinds);
      else if (JSON.stringify(kinds) !== JSON.stringify(fields)) refuse(at, 'the records differ');
      return entries.map(([, value]) => (value.kind === 'text' ? value.text : (value as { items: string[] }).items));
    });
    return { kind: 'records', fields, rows };
  }

  function value(node: Expression): Value {
    if (isAsExpression(node) || isParenthesizedExpression(node)) return value(node.expression);
    if (isStringLiteral(node)) return { kind: 'text', text: node.text };
    if (isObjectLiteralExpression(node)) return section(node);
    if (isArrowFunction(node)) return functionOf(node);
    if (isArrayLiteralExpression(node)) {
      return node.elements.every(isStringLiteral) ? { kind: 'list', items: listOf(node) } : records(node.elements, node);
    }
    return refuse(node);
  }

  function section(node: ObjectLiteralExpression): Value & { kind: 'section' } {
    return {
      kind: 'section',
      entries: node.properties.map((p): [string, Value] => {
        if (isPropertyAssignment(p) && isIdentifier(p.name)) return [p.name.text, value(p.initializer)];
        // A helper that is also a text of its own.
        if (isShorthandPropertyAssignment(p) && isIdentifier(p.name)) {
          const key = p.name.text, params = helpers.get(key) ?? refuse(p, 'unknown helper');
          return [key, { kind: 'function', params, body: (names) => `${object}.${key}(${names.map(name).join(', ')})` }];
        }
        return refuse(p);
      }),
    };
  }

  const words = section(table);
  const written = [...helpers].map(([key, params]) => {
    const translate = (functionOf(declared.get(key) as ArrowFunction) as Value & { kind: 'function' }).body;
    return `    private fun ${key}(${params.map((p) => `${p.name}: ${typeName(p)}`).join(', ')}): String = ${translate(params.map((p) => p.name))}`;
  });
  return { words, helpers: written };
}

const typeName = (p: Parameter): string => (p.type === 'optional' ? 'String?' : p.type);
const signature = (names: readonly Parameter[], defaults: boolean): string =>
  names.map((p) => `${name(p.name)}: ${typeName(p)}${defaults && p.type === 'optional' ? ' = null' : ''}`).join(', ');
const strings = (items: readonly string[]): string => `listOf(${items.map(quoted).join(', ')})`;

/** The interfaces both languages' objects are written against, from the Vietnamese table (the source of `Strings`). */
function interfaces(words: Value & { kind: 'section' }): string {
  const declared = new Map<string, string>();
  const declare = (type: string, text: string): void => {
    if (declared.has(type)) throw new Error(`Words: vi.ts: two sections would both be Words.${type}`);
    declared.set(type, text);
  };
  const member = (key: string, value: Value, path: string): string => {
    const type = path + capital(key);
    switch (value.kind) {
      case 'text': return `val ${name(key)}: String`;
      case 'list': return `val ${name(key)}: List<String>`;
      case 'function': return `fun ${name(key)}(${signature(value.params, true)}): String`;
      case 'section':
        declare(type, `    interface ${type} {\n${value.entries.map(([k, v]) => `        ${member(k, v, type)}\n`).join('')}    }\n`);
        return `val ${name(key)}: ${type}`;
      case 'records':
        declare(`${type}Item`, `    class ${type}Item(${value.fields.map(([field, kind]) => `val ${name(field)}: ${kind === 'text' ? 'String' : 'List<String>'}`).join(', ')})\n`);
        return `val ${name(key)}: List<${type}Item>`;
    }
  };
  const top = words.entries.map(([key, value]) => `    ${member(key, value, '')}\n`).join('');
  return `interface Words {\n${top}\n${[...declared.values()].join('\n')}}\n\n`
    + '/** A number as JavaScript writes it: 30, not 30.0. */\n'
    + 'internal fun jsNumber(value: Double): String = if (value == kotlin.math.floor(value)) value.toLong().toString() else value.toString()\n';
}

/** A language's lines, in the Vietnamese table's order and with its parameter names; anything that differs in shape stops the build. */
function members(vi: Value & { kind: 'section' }, other: Value & { kind: 'section' }, language: Language, path: string, indent: string): string {
  const own = new Map(other.entries);
  const at = `Words: ${language}.ts`;
  const extra = [...own.keys()].filter((key) => !vi.entries.some(([k]) => k === key));
  if (extra.length > 0) throw new Error(`${at}: not in vi.ts: ${path}${extra.join(', ')}`);
  return vi.entries.map(([key, expected]) => {
    const value = own.get(key);
    const differs = (): never => { throw new Error(`${at}: ${path}${key} is missing, or of another kind than in vi.ts`); };
    if (value === undefined || value.kind !== expected.kind) return differs();
    const type = path.split('.').map(capital).join('') + capital(key);
    switch (value.kind) {
      case 'text': return `${indent}override val ${name(key)}: String get() = ${quoted(value.text)}\n`;
      case 'list': return `${indent}override val ${name(key)}: List<String> get() = ${strings(value.items)}\n`;
      case 'function': {
        const params = (expected as typeof value).params;
        // A function may leave the last parameters out; what it takes must be of the same types.
        if (value.params.length > params.length || value.params.some((p, i) => p.type !== params[i]!.type)) return differs();
        const names = params.map((p) => p.name);
        return `${indent}override fun ${name(key)}(${signature(params, false)}): String = ${value.body(names)}\n`;
      }
      case 'section':
        return `${indent}override val ${name(key)}: Words.${type} = object : Words.${type} {\n`
          + `${members(expected as typeof value, value, language, `${path}${key}.`, `${indent}    `)}${indent}}\n`;
      case 'records': {
        if (JSON.stringify(value.fields) !== JSON.stringify((expected as typeof value).fields)) return differs();
        const items = value.rows.map((row) => `Words.${type}Item(${value.fields.map(([field], i) => {
          const cell = row[i]!;
          return `${name(field)} = ${typeof cell === 'string' ? quoted(cell) : strings(cell)}`;
        }).join(', ')})`);
        return `${indent}override val ${name(key)}: List<Words.${type}Item> get() = listOf(${items.join(', ')})\n`;
      }
    }
  }).join('');
}

/** Both files, read and written as Kotlin, with what was read of the Vietnamese one (the samples need its parameters). */
type Section = Value & { kind: 'section' };

/** [more] put into [base]: a section both have is one section; a line both have stops the build. */
function merged(base: Section, more: Section, path: string): Section {
  const entries = new Map(base.entries);
  for (const [key, value] of more.entries) {
    const had = entries.get(key);
    if (had === undefined) entries.set(key, value);
    else if (had.kind === 'section' && value.kind === 'section') entries.set(key, merged(had, value, `${path}${key}.`));
    else throw new Error(`Words: app.ts: ${path}${key} is already in the pages' words`);
  }
  return { ...base, entries: [...entries] };
}

/** A file of its own on the web (`Scripts/strings/groups.ts`), one section here. */
function section(name: string, table: Table): Table {
  return { words: { kind: 'section', entries: [[name, table.words]] }, helpers: table.helpers };
}

export function translateWords(sources: Record<Language, string>, app?: string, groups?: string, reports?: string): { files: Record<string, string>; vi: Table } {
  const api = new API();
  try {
    // A function's body is translated while its file is open, so both stay open until everything is written.
    const leases = { vi: api.createSourceFile('/words/vi.ts', sources.vi), en: api.createSourceFile('/words/en.ts', sources.en) };
    try {
      let vi = read('vi', leases.vi.sourceFile), en = read('en', leases.en.sourceFile);
      /** Another file's words, put in with the pages'. */
      const put = (path: string, source: string, as: (table: Table) => Table, skip: string[] = []) => {
        const lease = api.createSourceFile(path, source);
        try {
          const add = (table: Table, extra: Table): Table => ({ words: merged(table.words, extra.words, ''), helpers: [...table.helpers, ...extra.helpers] });
          vi = add(vi, as(read('vi', lease.sourceFile, skip)));
          en = add(en, as(read('en', lease.sourceFile, skip)));
        } finally {
          lease.dispose();
        }
      };
      if (app !== undefined) put('/words/app.ts', app, (table) => table);
      // groupWords picks a language by the page's: the app picks by the account's.
      if (groups !== undefined) put('/words/groups.ts', groups, (table) => section('groupKeys', table), ['groupWords']);
      if (reports !== undefined) put('/words/reports.ts', reports, (table) => section('reports', table));
      const object = (language: Language, table: Table): string => file(`Scripts/strings/${language}.ts`,
        `object ${OBJECT[language]} : Words {\n${table.helpers.map((h) => `${h}\n`).join('')}${members(vi.words, table.words, language, '', '    ')}}\n`);
      return {
        files: { 'Words.kt': file('Scripts/strings/vi.ts', interfaces(vi.words)), 'ViWords.kt': object('vi', vi), 'EnWords.kt': object('en', en) },
        vi,
      };
    } finally {
      leases.vi.dispose();
      leases.en.dispose();
    }
  } finally {
    api.close();
  }
}

export const kotlinWords = (sources: Record<Language, string>, app?: string): Record<string, string> => translateWords(sources, app).files;
