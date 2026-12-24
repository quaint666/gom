import { beforeEach, describe, expect, it } from 'vitest';

/** How things look where only a real browser can tell: colours as they are painted, and what a finger reaches. */

let root: HTMLElement;
beforeEach(() => {
  document.documentElement.style.colorScheme = '';
  root = document.createElement('div');
  document.body.replaceChildren(root);
});

const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
type Rgba = [number, number, number, number];

/** Any CSS colour as the browser paints it. */
function rgba(colour: string): Rgba {
  canvas.clearRect(0, 0, 1, 1);
  canvas.fillStyle = colour;
  canvas.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!, a! / 255];
}

const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as Rgba;

/** The colour behind an element's content: its own background and everything it lies on. */
function behind(el: Element | null): Rgba {
  if (el === null) return rgba(getComputedStyle(document.body).backgroundColor);
  return over(rgba(getComputedStyle(el).backgroundColor), behind(el.parentElement));
}

function contrast(a: Rgba, b: Rgba): number {
  const light = (c: Rgba) => {
    const [r, g, blue] = [c[0], c[1], c[2]].map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * blue!;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const readable = (selector: string) => {
  const el = root.querySelector(selector)!;
  return contrast(over(rgba(getComputedStyle(el).color), behind(el)), behind(el));
};

const thread = (rows: string) => { root.innerHTML = `<div class="chat" data-pane="thread"><section class="thread-pane"><div class="msgs">${rows}</div></section></div>`; };
const quote = '<button class="quote" type="button"><b>Minh</b><span>câu được trả lời</span></button>';
const ts = '<span class="ts">10:00</span>';

describe.each(['light', 'dark'])('your own messages with no bubble behind them (%s)', (scheme) => {
  beforeEach(() => { document.documentElement.style.colorScheme = scheme; });

  it('SET-6: the quote above your sticker, and the words for a removed one, can be read', () => {
    thread(`<div class="mrow out sticker"><div class="bcol"><div class="bub">${quote}<span class="txt gone">Nhãn dán đã bị gỡ</span>${ts}</div></div></div>`);
    for (const part of ['.quote b', '.quote span', '.txt.gone', '.ts']) expect(readable(part), part).toBeGreaterThanOrEqual(4.5);
  });

  it('SET-6: the time of one you took back can be read', () => {
    thread(`<div class="mrow out recalled"><div class="bcol"><div class="bub"><span class="txt gone">Đã thu hồi</span>${ts}</div></div></div>`);
    expect(readable('.ts')).toBeGreaterThanOrEqual(4.5);
  });

  it('SET-6: the quote, link, file and time of one that was not sent can be read', () => {
    thread(`<div class="mrow out" data-state="failed"><div class="bcol"><div class="bub">${quote}
      <a class="filecard" href="#"><span class="fi"><b>tệp.pdf</b><small>1 KB</small></span></a>
      <div class="audiocard"><div class="mid"><b>Ghi âm.wav</b><small>1 KB</small></div></div>
      <span class="txt">xem <a class="ext" href="#">https://example.com</a></span>${ts}</div></div></div>`);
    for (const part of ['.quote span', 'a.ext', '.filecard b', '.filecard small', '.audiocard small', '.ts']) expect(readable(part), part).toBeGreaterThanOrEqual(4.5);
  });
});

// no requirement: the focus ring, from design/design-notes.md
it('the keyboard\'s focus ring shows on your own bubble', async () => {
  const { userEvent } = await import('vitest/browser');
  for (const scheme of ['light', 'dark']) {
    document.documentElement.style.colorScheme = scheme;
    thread(`<div class="mrow out"><div class="bcol"><div class="bub">${quote}${ts}</div></div></div>`);
    // Tab from a button just before the bubble: after a mere blur, where the next Tab lands differs from run to run in Firefox.
    const before = document.createElement('button');
    root.prepend(before);
    before.focus();
    await userEvent.tab();
    const el = root.querySelector('.quote')!;
    expect(document.activeElement).toBe(el);
    expect(contrast(rgba(getComputedStyle(el).outlineColor), behind(el.parentElement)), scheme).toBeGreaterThanOrEqual(3);
  }
});

// no requirement: the look, from design/design-notes.md
it('a minimised call\'s bar covers no header of Settings, Contacts or the info page', () => {
  for (const [open, shell] of [['', '<div class="settings" data-open=""><div class="settings-menu"><header class="bar">a</header></div></div>'],
    ['privacy', '<div class="settings" data-open="privacy"><div class="settings-pane"><header class="bar">a</header></div></div>'],
    ['info', '<div class="info-sheet"><header class="bar">a</header></div>']] as const) {
    root.innerHTML = `<div class="call-bar"></div>${shell}`;
    const bar = root.querySelector('.call-bar')!.getBoundingClientRect();
    expect(root.querySelector('header')!.getBoundingClientRect().top, open).toBeGreaterThanOrEqual(bar.bottom);
  }
});

/** The edge drawn around a box: its border, or a line drawn inside it. */
function edge(el: Element): string {
  const style = getComputedStyle(el);
  if (parseFloat(style.borderTopWidth) > 0) return style.borderTopColor;
  return /(?:rgba?|color)\([^)]*\)/.exec(style.boxShadow)?.[0] ?? 'transparent';
}

// no requirement: the look, from design/design-notes.md
it('a switch that is off, and every field, has an edge that stands out 3 to 1 from the card', () => {
  for (const scheme of ['light', 'dark']) {
    document.documentElement.style.colorScheme = scheme;
    root.innerHTML = `<div class="card"><div class="pick"><input type="checkbox" id="s"><label for="s">a</label></div>
      <div class="input"><input type="text"></div><select><option>a</option></select></div>`;
    for (const part of ['input[type="checkbox"]', '.input', 'select']) {
      const el = root.querySelector(part)!;
      expect(contrast(rgba(edge(el)), behind(el.parentElement)), `${scheme} ${part}`).toBeGreaterThanOrEqual(3);
    }
  }
});

// no requirement: tap targets, from design/design-notes.md
it('the offline bar\'s retry, a tray\'s remove button and a search\'s clear button take a finger 40 px across', () => {
  root.innerHTML = `<div class="warn"><span>offline</span><button class="linkish" type="button">Thử lại</button></div>
    <div style="position: relative; margin: 40px; inline-size: 72px; block-size: 72px"><button class="ib tray-x" type="button"></button></div>
    <div style="margin: 40px"><button class="clear" type="button"></button></div>`;
  for (const part of ['.warn .linkish', '.tray-x', '.clear']) {
    const el = root.querySelector(part)!;
    const box = el.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    for (const dy of [-19, 19]) expect(document.elementFromPoint(x, Math.max(0, y + dy)), `${part} ${dy}`).toBe(el);
  }
});

// no requirement: contrast while held, from design/design-notes.md
it('a main button held down in dark mode keeps its white words readable', () => {
  document.documentElement.style.colorScheme = 'dark';
  const sheets = [...document.styleSheets].flatMap((s) => [...s.cssRules]) as CSSStyleRule[];
  const held = sheets.find((r) => r.selectorText === '.btn:active')!.style.background;
  root.innerHTML = '<button class="btn" type="button">a</button>';
  const button = root.querySelector<HTMLElement>('button')!;
  const words = rgba(getComputedStyle(button).color);
  button.style.transition = 'none';
  button.style.background = held;
  expect(contrast(words, rgba(getComputedStyle(button).backgroundColor))).toBeGreaterThanOrEqual(4.5);
});
