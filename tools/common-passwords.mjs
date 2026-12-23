// Builds src/Gom.Web/Auth/common-passwords.txt, the passwords Gom refuses (ACC-5): our own few (common-passwords-extra.txt), then
// every password of 10 to 128 characters in SecLists' top million (MIT licence), lower-cased, most common first.
// Run it with `node tools/common-passwords.mjs`; the common-passwords workflow runs it monthly.
import { readFile, writeFile } from 'node:fs/promises';

const FILE = 'Passwords/Common-Credentials/Pwdb_top-1000000.txt';
const [MIN, MAX] = [10, 128];   // the shortest and longest password Gom takes (PasswordPolicy)

async function get(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response;
}

const commits = await (await get(`https://api.github.com/repos/danielmiessler/SecLists/commits?path=${FILE}&per_page=1`)).json();
const { sha, commit } = commits[0];
const source = await (await get(`https://raw.githubusercontent.com/danielmiessler/SecLists/${sha}/${FILE}`)).text();
const extra = await readFile('tools/common-passwords-extra.txt', 'utf8');

const kept = new Set();
for (const line of [...extra.split('\n'), ...source.split('\n')]) {
  const password = line.replace(/\r$/, '').trim().toLowerCase();
  const length = [...password].length;
  if (length >= MIN && length <= MAX) kept.add(password);
}
if (kept.size < 3000) throw new Error(`Only ${kept.size} passwords: the source has changed shape.`);

await writeFile('src/Gom.Web/Auth/common-passwords.txt', [...kept].join('\n') + '\n');
await writeFile('tools/common-passwords.source', `danielmiessler/SecLists ${FILE}\ncommit ${sha} (${commit.committer.date.slice(0, 10)})\n`);
console.log(`${kept.size} passwords, source commit ${sha.slice(0, 10)}`);
