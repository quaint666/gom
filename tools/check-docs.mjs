#!/usr/bin/env node
// Checks what a script can settle about the docs: that what they point at is there. Whether a sentence is true is not checked.
//
//   node tools/check-docs.mjs
//
// Fails when: a relative link or anchor in a Markdown file does not resolve; a current document names a file in backticks that
// is not there; a comment names a source file that is not there, or points at a document, section or decision that is not there; a tracked text file holds a private IP
// address, an email address or a home path; a current document uses a retired name; an exception below is no longer needed
// (so the lists only shrink); or a check found nothing to look at.
// It reads what git tracks, so a new file is seen once it is added. It detects a private detail: it cannot unpublish one.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const read = (file) => readFileSync(posix.join(root, file), 'utf8');

/** Records of what was decided, learnt or planned at the time: what they name may since have gone. */
const history = /^docs\/(?:decisions|lessons|redesign|voice-calls|threads-and-rooms|encryption)\.md$|^docs\/superpowers\//;
/** Retired names may also stand where each release is told. */
const retiredAllowed = /^docs\/releases\.md$/;
const retired = ['lit-html'];

/** Named in current documents and rightly not tracked. */
const notTracked = new Map([
  ['desktop/release/', 'where the desktop packages are built'],
  ['rpm/x86_64/', 'a folder of the published package repository'],
  ['tools/review/', 'where a review writes its files; ignored by git'],
]);
/** A sentence in a current document that keeps a retired name to say what was there before: the file, and words from its line. */
const retiredLines = [
  ['docs/architecture.md', 'The text below is the first choice'],
  ['docs/architecture.md', 'Chosen first: TypeScript with lit-html'],
  ['docs/architecture.md', 'the same stack as Bloomy and Peekbox'],
];
/** Named in comments and rightly not tracked: what the build writes, a library, and a file kept out of the repository. */
const notSource = new Set([
  'wwwroot/css/gom.css', 'gom.css', 'wwwroot/js/main.js', 'wwwroot/terms-words.json', 'keys.js', 'link.js', 'video.js', 'video-worker.js', 'heic-worker.js', 'legal.js', 'e2e.js', 'notice.js', 'wwwroot/assets.json', 'bundle.json', 'org.json', 'google-services.json',
]);
/** Made-up values that only look private. */
const madeUp = new Set([
  '10.9.9.9', '192.168.1.10', '/home/a', '/home/builder',
  'a@b.com', 'a@b.co', 'a@all.com', 'a@Mẹ.com', 'me@Mai.com', 'push@gom.test', 'x@gom.test', 'user@fcm.googleapis.com',
  'sender@gom-test.iam.gserviceaccount.com',
]);
/** Domains nobody owns a mailbox at (RFC 2606), and GitHub's address for hiding one. */
const publicDomain = /@(?:[\w-]+\.)*(?:example|example\.com|example\.org|users\.noreply\.github\.com)$/;

const problems = [];
const looked = { links: 0, paths: 0, 'names in comments': 0, pointers: 0, 'text files': 0, 'current documents': 0 };
const used = new Set();
const lines = (text) => text.split('\n');
const markdown = tracked.filter((f) => f.endsWith('.md'));
const folders = new Set(tracked.flatMap((f) => f.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))));
const exists = (path) => tracked.includes(path) || folders.has(path);
/** A path written short, such as `calls/CallService.kt`, is found by its end. */
const bySuffix = (path) => [...tracked, ...folders].some((t) => `/${t}`.endsWith(`/${path}`));
const headings = (file) => lines(read(file).replace(/^```[\s\S]*?^```/gm, '')).flatMap((l) => /^#{1,6}\s+(.*)$/.exec(l)?.[1] ?? []);
/** GitHub's anchor for a heading. */
const anchor = (heading) => heading.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim().toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, '').replace(/ /g, '-');

// Relative links and anchors.
for (const file of markdown) {
  lines(read(file)).forEach((line, i) => {
    for (const [, link] of line.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z][a-z+.-]*:/i.test(link)) continue;
      looked.links++;
      const [path, hash] = link.split('#');
      const target = path ? posix.join(posix.dirname(file), path).replace(/\/$/, '') : file;
      if (!exists(target)) problems.push(`${file}:${i + 1}: the link ${link} leads nowhere`);
      else if (hash && target.endsWith('.md') && !headings(target).map(anchor).includes(hash)) problems.push(`${file}:${i + 1}: ${target} has no heading #${hash}`);
    }
  });
}

// Files and folders that current documents name in backticks.
const pathLike = /`([\w.-]+(?:\/[\w.-]+)+\/?)`/g;
const fileEnding = /\.(?:cs|csproj|ts|tsx|md|yml|yaml|sh|mjs|js|json|css|html|kt|kts|py|props|svg|toml)$|\/$/;
for (const file of markdown.filter((f) => !history.test(f))) {
  looked['current documents']++;
  lines(read(file)).forEach((line, i) => {
    for (const [, named] of line.matchAll(pathLike)) {
      if (!fileEnding.test(named)) continue;
      looked.paths++;
      const path = named.replace(/\/$/, '').replace(/^\.\//, '');
      if (bySuffix(path) || exists(posix.join(posix.dirname(file), path))) continue;
      if (notTracked.has(named)) used.add(named);
      else problems.push(`${file}:${i + 1}: names ${named}, which is not there`);
    }
    for (const name of retired) {
      if (retiredAllowed.test(file) || !line.includes(name)) continue;
      const kept = retiredLines.find(([f, words]) => f === file && line.includes(words));
      if (kept) used.add(kept[1]);
      else problems.push(`${file}:${i + 1}: uses the retired name ${name}`);
    }
  });
}

// Source files that comments name. A line is read as a comment by how it starts, or from a // after code.
const commentStarts = ['//', '/*', '*', '#', '<!--'];
/** The part of a line that is a comment, or nothing. */
const commentOf = (line) => {
  const text = line.trimStart();
  const start = commentStarts.find((s) => text.startsWith(s));
  if (start) return text.slice(start.length);
  const after = line.search(/\s\/\//);
  return after < 0 ? '' : line.slice(after + 3);
};
const sourceName = /(?<![\w.*/-])(?:[\w.-]+\/)*[\w-][\w.-]*\.(?:cs|ts|tsx|kt|kts|mjs|js|css|html|sh|yml|yaml|json|py|props)(?![\w/-])/g;
for (const file of tracked.filter((f) => !/\.(?:md|svg|json|txt)$|lock/.test(f) && f !== 'tools/check-docs.mjs')) {
  lines(read(file)).forEach((line, i) => {
    for (const [named] of commentOf(line).matchAll(sourceName)) {
      // Documents are the pointers' business, below.
      if (/^(?:docs|design)\//.test(named)) continue;
      looked['names in comments']++;
      if (bySuffix(named)) continue;
      if (notSource.has(named)) used.add(named);
      else problems.push(`${file}:${i + 1}: a comment names ${named}, which is not there`);
    }
  });
}

// Pointers from code and tests into documents: the file, and the section, decision, date or heading given after it.
const pointer = /(?<![\w/.-])((?:docs|design)\/[\w./-]*\w)((?:\s*§|,| \(")[^)\n]*)?/g;
const numbers = (list) => list.match(/\d+[a-z]?/g) ?? [];
const several = '\\d+[a-z]?(?:(?:,| and| to|, §| to §| §)\\s*§?\\d+[a-z]?(?![\\w-]))*';
for (const file of tracked.filter((f) => !f.endsWith('.md') && f !== 'tools/check-docs.mjs')) {
  const text = read(file);
  if (!text.includes('docs/') && !text.includes('design/')) continue;
  lines(text).forEach((line, i) => {
    for (const [, path, rest = ''] of line.matchAll(pointer)) {
      if (!/\.[a-z]+$/.test(path)) continue;
      looked.pointers++;
      const miss = (what) => problems.push(`${file}:${i + 1}: points at ${path} ${what}`);
      if (!bySuffix(path)) { miss('which is not there'); continue; }
      if (!path.endsWith('.md') || rest === '') continue;
      const titles = headings(path);
      const section = (n) => titles.some((t) => t.startsWith(`${n}. `));
      for (const [list] of rest.matchAll(new RegExp(`(?:§|\\bsections? )\\s*${several}`, 'g'))) {
        for (const n of numbers(list)) if (!section(n)) miss(`section ${n}, which it does not have`);
      }
      for (const [list] of rest.matchAll(new RegExp(`\\bdecisions? ${several}`, 'g'))) {
        for (const n of numbers(list)) if (!new RegExp(`^${n}\\. `, 'm').test(read(path))) miss(`decision ${n}, which it does not have`);
      }
      for (const [date] of rest.matchAll(/\d{4}-\d\d-\d\d/g)) {
        if (path === 'docs/decisions.md' && !read(path).includes(`- ${date}`)) miss(`a decision of ${date}, which it does not have`);
      }
      for (const [, title] of rest.matchAll(/"([^"]+)"/g)) {
        if (!titles.some((t) => t.startsWith(title))) miss(`"${title}", which is not one of its headings`);
      }
    }
  });
}

// Private details in any tracked text. Left out: drawings (their numbers look like addresses) and the list of refused passwords,
// which is other people's published passwords.
const notText = /\.(?:png|webp|jpe?g|gif|ico|woff2?|mp4|webm|jar|ogg|mp3|wav|svg|keystore)$|(?:^|\/)package-lock\.json$|^src\/Gom\.Web\/Auth\/common-passwords\.txt$/;
const privateDetail = /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2})\b|(?:\/home|\/Users)\/[A-Za-z][\w-]*|[\p{L}\p{N}_.%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[a-z]{2,}\b/gu;
for (const file of tracked.filter((f) => !notText.test(f) && f !== 'tools/check-docs.mjs')) {
  looked['text files']++;
  lines(read(file)).forEach((line, i) => {
    for (const [found] of line.matchAll(privateDetail)) {
      if (publicDomain.test(found)) continue;
      if (madeUp.has(found)) used.add(found);
      else problems.push(`${file}:${i + 1}: looks private: ${found}`);
    }
  });
}

for (const entry of [...notTracked.keys(), ...retiredLines.map(([, words]) => words), ...notSource, ...madeUp]) {
  if (!used.has(entry)) problems.push(`tools/check-docs.mjs: the exception "${entry}" is no longer needed: take it out`);
}
for (const [what, n] of Object.entries(looked)) if (n === 0) problems.push(`found no ${what} to check`);

console.log(Object.entries(looked).map(([what, n]) => `${n} ${what}`).join(', '));
for (const p of problems) console.error(`ERROR ${p}`);
if (problems.length > 0) process.exit(1);
