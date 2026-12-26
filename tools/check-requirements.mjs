#!/usr/bin/env node
// Checks that tests and docs/requirements.md agree (docs/requirements.md, "How to read this").
//
//   node tools/check-requirements.mjs           report; fail on a broken rule or on anything worse than the baseline
//   node tools/check-requirements.mjs --update  write today's gaps to tools/requirements-baseline.json
//   node tools/check-requirements.mjs --strict  also fail while any requirement is untested or any test untagged
//
// A requirement is a line "- AREA-n  text" in docs/requirements.md; a line starting "[planned]" is not built and needs no test,
// and one starting "[no test: why]" cannot be shown by a test run.
// A line starting "[on: android, server]" needs a test from each client it names (web, server, android, desktop): one's test does
// not cover another. A line that names none needs a test from any. A client still without one is listed as "AREA-n:client".
// How a test carries its requirement:
//   browser, desktop   it('ACC-6: ...'), or it('ACC-6, ACC-7: ...')
//   server             [Trait("Requirement", "ACC-6")] (one per requirement) on the test or its class
//   Android            // Requirement: ACC-6   above the test or its class (the app's, the core's, the shared module's, the MLS library's and its Rust tests)
//   shell check        # Requirement: ACC-6    anywhere in the script
// A test no requirement describes says so: "// no requirement: why" above it or its class, or, at the left margin,
// "// no requirements in this file: why" ("#" in a shell script).
// Fails when: an ID is written twice or unknown; a requirement or a test is untested or untagged and not in the
// baseline; or the baseline lists a gap that is closed (so the list only shrinks).
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const strict = process.argv.includes('--strict');
const ID = '[A-Z][A-Z0-9]{1,3}-\\d+';
/** Who can be asked for a test, and the folder its tests are in. */
const CLIENTS = { web: 'src/Gom.Web/ScriptTests/', server: 'tests/', android: 'android/', desktop: 'desktop/' };

function walk(dir, keep, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'bin' || name === 'obj' || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, keep, out); else if (keep(name)) out.push(path);
  }
  return out;
}

const problems = [];
const requirements = new Map();   // id -> { planned, line }
readFileSync(join(root, 'docs/requirements.md'), 'utf8').split('\n').forEach((text, i) => {
  const m = new RegExp(`^- (${ID})\\s+(.*)$`).exec(text);
  if (m === null) return;
  if (requirements.has(m[1])) problems.push(`docs/requirements.md:${i + 1}: ${m[1]} is written twice (first at line ${requirements.get(m[1]).line})`);
  else {
    const on = /^\[on: ([^\]]*)\]/.exec(m[2])?.[1].split(/,\s*/) ?? [];
    for (const client of on) if (!Object.hasOwn(CLIENTS, client)) problems.push(`docs/requirements.md:${i + 1}: ${m[1]} names no such client: "${client}" (${Object.keys(CLIENTS).join(', ')})`);
    requirements.set(m[1], { planned: m[2].startsWith('[planned]'), noTest: /^\[no test: [^\]\s][^\]]*\]/.test(m[2]), on, line: i + 1 });
  }
});

/** id -> files that test it. */
const tested = new Map();
const note = (id, file, line) => {
  if (!requirements.has(id)) { problems.push(`${file}:${line}: names ${id}, which is not in docs/requirements.md`); return; }
  if (!tested.has(id)) tested.set(id, new Set());
  tested.get(id).add(file);
};

/** file -> how many of its tests name no requirement and give no reason. */
const untagged = new Map();
const counts = {};   // set -> { tests, tagged, excepted }
const count = (set, file, ids, excepted) => {
  const c = counts[set] ??= { tests: 0, tagged: 0, excepted: 0 };
  c.tests++;
  if (ids) c.tagged++;
  else if (excepted) c.excepted++;
  else untagged.set(file, (untagged.get(file) ?? 0) + 1);
};
// A reason is required. In a comment above one test or its class, or once at the left margin for a whole file.
const oneReason = /(?:\/\/|#) no requirement: \S/;
const fileReason = /^(?:\/\/|#) no requirements in this file: \S/m;
const lineOf = (source, index) => source.slice(0, index).split('\n').length;
const each = (dir, keep, visit) => {
  for (const path of walk(join(root, dir), keep)) visit(relative(root, path).replaceAll('\\', '/'), readFileSync(path, 'utf8'));
};

// Browser and desktop tests: a title that starts with one or more IDs and a colon.
const declaration = /^[ \t]*(?:it|test)(?:\.\w+)*(?=[(`])/gm;
const ownTitle = /^[ \t]*(?:it|test)(?:\.(?!each\b|for\b)\w+)*\(\s*(['"`])/;
const tableTitle = /\)\(\s*(['"`])/;
const idsFirst = new RegExp(`^((?:${ID})(?:,\\s*${ID})*):\\s`);
for (const [set, dir] of [['browser', 'src/Gom.Web/ScriptTests'], ['desktop', 'desktop/tests']]) {
  each(dir, (n) => /\.test\.tsx?$/.test(n), (file, source) => {
    const whole = fileReason.test(source);
    const found = [...source.matchAll(declaration)];
    found.forEach((d, i) => {
      const body = source.slice(d.index, found[i + 1]?.index);
      const title = ownTitle.exec(body) ?? tableTitle.exec(body);
      const ids = title === null ? null : idsFirst.exec(body.slice(title.index + title[0].length));
      if (ids !== null) for (const id of ids[1].split(/,\s*/)) note(id, file, lineOf(source, d.index));
      const before = source.slice(0, d.index).split('\n').slice(0, -1);
      const above = before.slice(before.findLastIndex((l) => !l.trim().startsWith('//')) + 1).join('\n');
      count(set, file, ids !== null, whole || oneReason.test(above));
    });
  });
}

// Server and Android tests: the attributes, annotations and comments above a test, or above its class.
function marked(set, file, source, { isTest, namedIn }) {
  const whole = fileReason.test(source);
  let above = [], depth = 0, type = { ids: false, excepted: false };
  for (const text of source.split('\n')) {
    const line = text.trim();
    const bare = line.replace(/"(?:\\.|[^"\\])*"/g, '""');
    const isComment = line.startsWith('//') || line.startsWith('/*') || line.startsWith('*');
    const opens = /^(?:#\[|[[@])/.test(line);
    const code = bare.replace(/^(?:\[.*?\]\s*|@[\w.]+(?:\([^)]*\))?\s*)+/, '');
    const declares = !isComment && depth === 0 && /^(?:[a-z]+\s+)*(?:class|record|struct|fn|fun|async|void|Task|ValueTask)\b/.test(code);
    if (declares) {
      const block = [...above, line].join('\n');
      const here = { ids: namedIn(block), excepted: oneReason.test(block) };
      if (/\b(?:class|record|struct)\b/.test(code)) { if (!/^\s/.test(text)) type = here; }
      else if (isTest.test(block)) count(set, file, here.ids || type.ids, whole || here.excepted || type.excepted);
      above = [];
    } else if (isComment || opens || depth > 0) {
      above.push(line);
      if (!isComment) depth += (bare.match(/[[(]/g)?.length ?? 0) - (bare.match(/[\])]/g)?.length ?? 0);
    } else above = [];
  }
}
const trait = new RegExp(`Trait\\(\\s*"Requirement"\\s*,\\s*"(${ID})"\\s*\\)`, 'g');
each('tests', (n) => n.endsWith('.cs'), (file, source) => {
  for (const m of source.matchAll(trait)) note(m[1], file, lineOf(source, m.index));
  marked('server', file, source, { isTest: /\[(?:Fact|Theory)\b/, namedIn: (block) => block.search(trait) >= 0 });
});
const kotlinIds = new RegExp(`// Requirement: ((?:${ID})(?:,\\s*${ID})*)`, 'g');
for (const [set, dir, end, isTest] of [
  ['android', 'android/app/src/test', '.kt', /@Test\b/],
  ['android', 'android/calls/src/test', '.kt', /@Test\b/],
  ['android', 'android/core/src/test', '.kt', /@Test\b/],
  ['android', 'android/core/src/androidTest', '.kt', /@Test\b/],
  ['android', 'android/mls/src/androidTest', '.kt', /@Test\b/],
  ['android', 'android/shared/src/test', '.kt', /@Test\b/],
  ['rust', 'android/mls/rust/tests', '.rs', /#\[test\]/],
]) {
  each(dir, (n) => n.endsWith(end), (file, source) => {
    for (const m of source.matchAll(kotlinIds)) for (const id of m[1].split(/,\s*/)) note(id, file, lineOf(source, m.index));
    marked(set, file, source, { isTest, namedIn: (block) => block.search(kotlinIds) >= 0 });
  });
}

// Shell checks: one script is one test.
const shellIds = new RegExp(`^# Requirement: ((?:${ID})(?:,\\s*${ID})*)`, 'gm');
each('desktop', (n) => n.endsWith('check.sh'), (file, source) => {
  const found = [...source.matchAll(shellIds)];
  for (const m of found) for (const id of m[1].split(/,\s*/)) note(id, file, lineOf(source, m.index));
  count('shell', file, found.length > 0, fileReason.test(source));
});

// What is untested, by area.
const areas = new Map();
for (const [id, r] of requirements) {
  const area = id.split('-')[0];
  const a = areas.get(area) ?? { total: 0, planned: 0, noTest: 0, tested: 0, missing: [] };
  a.total++;
  if (r.planned) a.planned++;
  else if (r.noTest) a.noTest++;
  else {
    const files = [...(tested.get(id) ?? [])];
    const without = r.on.filter((client) => Object.hasOwn(CLIENTS, client) && !files.some((f) => f.startsWith(CLIENTS[client])));
    if (without.length > 0) a.missing.push(...without.map((client) => `${id}:${client}`));
    else if (files.length === 0) a.missing.push(id);
    else a.tested++;
  }
  areas.set(area, a);
}
let missing = 0;
console.log('area  built  tested  untested  no test  planned');
for (const [area, a] of areas) {
  const built = a.total - a.planned;
  missing += a.missing.length;
  console.log(`${area.padEnd(5)} ${String(built).padStart(5)} ${String(a.tested).padStart(7)} ${String(a.missing.length).padStart(9)} ${String(a.noTest).padStart(8)} ${String(a.planned).padStart(8)}`);
}
console.log(`\n${requirements.size} requirements, ${missing} tests missing from built ones (a line counts once for each client it names).`);
console.log('\ntests    total  tagged  excused  untagged');
for (const [set, c] of Object.entries(counts)) {
  console.log(`${set.padEnd(7)} ${String(c.tests).padStart(6)} ${String(c.tagged).padStart(7)} ${String(c.excepted).padStart(8)} ${String(c.tests - c.tagged - c.excepted).padStart(9)}`);
}

// The ratchet: what is untested or untagged today is written down, and may only get shorter.
const baselinePath = join(root, 'tools/requirements-baseline.json');
const now = {
  untested: [...areas.values()].flatMap((a) => a.missing),
  untagged: Object.fromEntries([...untagged].sort(([a], [b]) => (a < b ? -1 : 1))),
};
if (process.argv.includes('--update')) writeFileSync(baselinePath, JSON.stringify(now, null, 1) + '\n');
const before = JSON.parse(readFileSync(baselinePath, 'utf8'));
const stale = 'run node tools/check-requirements.mjs --update and commit the result';
for (const id of now.untested) if (!before.untested.includes(id)) problems.push(`${id} has no test`);
for (const id of before.untested) if (!now.untested.includes(id)) problems.push(`${id} is in the baseline but no longer untested: ${stale}`);
for (const file of new Set([...Object.keys(now.untagged), ...Object.keys(before.untagged)])) {
  const is = now.untagged[file] ?? 0, was = before.untagged[file] ?? 0;
  if (is > was) problems.push(`${file}: ${is - was} more test(s) name no requirement (start the title or add the trait with its ID, or say "no requirement: why")`);
  if (is < was) problems.push(`${file}: the baseline says ${was} untagged, there are ${is}: ${stale}`);
}

for (const p of problems) console.error(`ERROR ${p}`);
const left = missing + Object.keys(now.untagged).length;
if (problems.length > 0 || (strict && left > 0)) process.exit(1);
