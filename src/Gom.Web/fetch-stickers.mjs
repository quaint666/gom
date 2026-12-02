// Fetches the sticker pictures that are missing from wwwroot/stickers: one for each sticker the page offers (Scripts/stickers.ts, made
// from the emoji list) or still accepts (its NOT_OFFERED), from Noto Emoji (Google, Apache License 2.0) at one pinned commit, unchanged.
// A picture already there is never replaced, so a sticker once sent keeps its look. Prints what it fetched and what Noto lacks.
//
//   node fetch-stickers.mjs
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

/** Noto Emoji's commit the pictures come from (its 2D/svg folder; flags from third_party/region-flags/waved-svg). */
const NOTO = '99701e07d3d1fe1bdbcdb14964547f0fd592966f';
const RAW = `https://raw.githubusercontent.com/googlefonts/noto-emoji/${NOTO}`;
const DIR = 'wwwroot/stickers';

/**
 * Whether the text begins with an `<svg` element, after only whitespace, an XML line, comments and a doctype. Read with indexOf, one
 * step at a time, so no input can make it slow (a regular expression with nested repeats can).
 */
function startsAsSvg(text) {
  let at = 0;
  for (;;) {
    while (at < text.length && /\s/.test(text[at])) at++;
    const skip = (open, close) => {
      if (!text.startsWith(open, at)) return false;
      const end = text.indexOf(close, at + open.length);
      if (end < 0) return null;
      at = end + close.length;
      return true;
    };
    let step = skip('<?xml', '?>');
    if (step === false) step = skip('<!--', '-->');
    if (step === false && text.startsWith('<!DOCTYPE', at)) {
      const bracket = text.indexOf('[', at), close = text.indexOf('>', at);
      if (close < 0) return false;
      if (bracket >= 0 && bracket < close) { const subset = text.indexOf(']', bracket); const end = subset < 0 ? -1 : text.indexOf('>', subset); if (end < 0) return false; at = end + 1; }
      else at = close + 1;
      step = true;
    }
    if (step === null) return false;
    if (step === false) return /^<svg[\s>]/.test(text.slice(at, at + 6));
  }
}

// The page's own list, bundled for Node, so the codes come from the one place they are made.
const bundled = await build({ entryPoints: ['Scripts/stickers.ts'], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error' });
const { STICKERS, NOT_OFFERED } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

const isFlag = (code) => /^1f1e[6-9a-f]_1f1/.test(code) || code.startsWith('1f1f');
const missing = [...STICKERS, ...NOT_OFFERED].filter((code) => !existsSync(`${DIR}/${code}.svg`));
const lacking = [];
for (const code of missing) {
  const url = isFlag(code) ? `${RAW}/third_party/region-flags/waved-svg/emoji_u${code}.svg` : `${RAW}/2D/svg/emoji_u${code}.svg`;
  const r = await fetch(url);
  if (r.status === 404) { lacking.push(code); continue; }
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  // Kept byte for byte (some declare ISO-8859-1); read as Latin-1 only to check it, which loses nothing.
  const bytes = Buffer.from(await r.arrayBuffer());
  const svg = bytes.toString('latin1');
  // A picture only: an SVG (after an XML line, comments, or Illustrator's doctype) with no script, event handler, embedded document, or
  // entity that refers to another (the "billion laughs"). A sticker is also opened on its own, not just in an <img>.
  const start = startsAsSvg(svg);
  const bad = svg.match(/<script|<foreignObject|\son\w+\s*=|javascript:|<!ENTITY[^>]*&/i);
  if (!start || bad) throw new Error(`${code}: not a plain SVG picture (${bad?.[0] ?? 'no <svg> start'})`);
  await writeFile(`${DIR}/${code}.svg`, bytes);
}
console.log(`fetched ${missing.length - lacking.length} of ${missing.length} missing`);
if (lacking.length > 0) console.log(`Noto has no picture for: ${lacking.join(' ')}`);
