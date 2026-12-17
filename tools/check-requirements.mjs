#!/usr/bin/env node
// Checks that tests and docs/requirements.md agree (docs/requirements.md, "How to read this").
//
//   node tools/check-requirements.mjs          report; fail only on a broken rule
//   node tools/check-requirements.mjs --strict also fail when a requirement has no test
//
// A requirement is a line "- AREA-n  text" in docs/requirements.md; a line starting "[planned]" is not built and needs no test.
// A browser test carries its requirement at the start of its title: it('ACC-6: ...'), or it('ACC-6, ACC-7: ...').
// A server test carries it as [Trait("Requirement", "ACC-6")] (one trait per requirement) on the test or its class.
// Fails when: an ID is written twice in the file, or a test names an ID that is not in it.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const strict = process.argv.includes('--strict');
const ID = '[A-Z][A-Z0-9]{1,3}-\\d+';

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
  else requirements.set(m[1], { planned: m[2].startsWith('[planned]'), line: i + 1 });
});

/** id -> files that test it. */
const tested = new Map();
const note = (id, file, line) => {
  if (!requirements.has(id)) { problems.push(`${file}:${line}: names ${id}, which is not in docs/requirements.md`); return; }
  if (!tested.has(id)) tested.set(id, new Set());
  tested.get(id).add(file);
};

// Browser tests: a title that starts with one or more IDs and a colon.
const title = new RegExp(`\\b(?:it|test)(?:\\.\\w+)*(?:\\([^)]*\\))?\\(\\s*(['"\`])((?:${ID})(?:,\\s*${ID})*):\\s`, 'g');
for (const path of walk(join(root, 'src/Gom.Web/ScriptTests'), (n) => /\.test\.tsx?$/.test(n))) {
  const file = relative(root, path);
  const source = readFileSync(path, 'utf8');
  for (const m of source.matchAll(title)) {
    const line = source.slice(0, m.index).split('\n').length;
    for (const id of m[2].split(/,\s*/)) note(id, file, line);
  }
}

// Server tests: [Trait("Requirement", "ID")].
const trait = new RegExp(`Trait\\(\\s*"Requirement"\\s*,\\s*"(${ID})"\\s*\\)`, 'g');
for (const path of walk(join(root, 'tests'), (n) => n.endsWith('.cs'))) {
  const file = relative(root, path);
  const source = readFileSync(path, 'utf8');
  for (const m of source.matchAll(trait)) note(m[1], file, source.slice(0, m.index).split('\n').length);
}

// What is untested, by area.
const areas = new Map();
for (const [id, r] of requirements) {
  const area = id.split('-')[0];
  const a = areas.get(area) ?? { total: 0, planned: 0, tested: 0, missing: [] };
  a.total++;
  if (r.planned) a.planned++;
  else if (tested.has(id)) a.tested++;
  else a.missing.push(id);
  areas.set(area, a);
}
let missing = 0;
console.log('area  built  tested  untested  planned');
for (const [area, a] of areas) {
  const built = a.total - a.planned;
  missing += a.missing.length;
  console.log(`${area.padEnd(5)} ${String(built).padStart(5)} ${String(a.tested).padStart(7)} ${String(a.missing.length).padStart(9)} ${String(a.planned).padStart(8)}`);
}
console.log(`\n${requirements.size} requirements, ${missing} built ones without a test.`);
if (process.env.GITHUB_ACTIONS === undefined && missing > 0) console.log('Untested: ' + [...areas.values()].flatMap((a) => a.missing).join(' '));
for (const p of problems) console.error(`ERROR ${p}`);
if (problems.length > 0 || (strict && missing > 0)) process.exit(1);
