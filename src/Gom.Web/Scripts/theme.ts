export type Scheme = 'light' | 'dark';
const KEY = 'color-scheme';

export function applyScheme(override: Scheme | null): void {
  const meta = document.querySelector('meta[name="color-scheme"]');
  meta?.setAttribute('content', override ?? 'light dark');
  try {
    if (override === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, override);
  } catch { /* site data blocked: the scheme still applies for this visit */ }
}

export function storedScheme(): Scheme | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch { return null; }
}

/** What the person chose: follow the system, or light, or dark. */
export type Choice = 'system' | Scheme;
export const chosenScheme = (): Choice => storedScheme() ?? 'system';
export const chooseScheme = (choice: Choice): void => applyScheme(choice === 'system' ? null : choice);

/** The six pairs a person can choose, in the order Settings shows them. The codes are Chat/Appearance.cs's (a server test checks). */
export const PALETTES = ['ngoc', 'la', 'troi', 'man', 'nghe', 'son'] as const;
export type Palette = typeof PALETTES[number];
export const isPalette = (value: unknown): value is Palette => typeof value === 'string' && (PALETTES as readonly string[]).includes(value);

const PALETTE_KEY = 'gom-palette';

/** The colour this device last heard of (Settings, or the account on the last page); Ngọc until then. */
export function storedPalette(): Palette {
  try { const value = localStorage.getItem(PALETTE_KEY); if (isPalette(value)) return value; } catch { /* storage off */ }
  return 'ngoc';
}

/**
 * Draws the pages in this colour from now on, remembers it for the next page (theme-init.js reads it before the first paint), and
 * gives the browser's bar the same colour.
 */
export function applyPalette(palette: Palette, root: HTMLElement = document.documentElement): void {
  if (palette === 'ngoc') delete root.dataset['palette']; else root.dataset['palette'] = palette;
  try { localStorage.setItem(PALETTE_KEY, palette); } catch { /* remembered for this page only */ }
  syncThemeColor(root);
}

/** The browser's bar takes the page's main colour, as the stylesheet resolves it, so the colour is written in one place. */
export function syncThemeColor(root: HTMLElement = document.documentElement): void {
  const colour = getComputedStyle(root).getPropertyValue('--btn').trim();
  if (colour !== '') document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colour);
}

/** For the code that changes it, and for another tab that hears of the change. */
export const PALETTE_STORAGE_KEY = PALETTE_KEY;

/** The backgrounds behind the messages, in the order Settings shows them; "plain" has none. The codes are Chat/Appearance.cs's. */
export const PATTERNS = ['plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice', 'lixi'] as const;
export type Pattern = typeof PATTERNS[number];
export const isPattern = (value: unknown): value is Pattern => typeof value === 'string' && (PATTERNS as readonly string[]).includes(value);

const PATTERN_KEY = 'gom-pattern';

/** The background this device last heard of; plain until then. */
export function storedPattern(): Pattern {
  try { const value = localStorage.getItem(PATTERN_KEY); if (isPattern(value)) return value; } catch { /* storage off */ }
  return 'plain';
}

/** Remembers the background for this device's pages (the chat page draws it from here). */
export function rememberPattern(pattern: Pattern): void {
  try { localStorage.setItem(PATTERN_KEY, pattern); } catch { /* remembered for this page only */ }
}

const BLACK_KEY = 'gom-black';

/** Whether this device draws dark pages on pure black (for OLED screens). Per device, like light and dark: it is about the screen. */
export function storedBlack(): boolean {
  try { return localStorage.getItem(BLACK_KEY) === '1'; } catch { return false; }
}

/** Turns pure black on or off for this device's pages, now and from the first paint of the next (theme-init.js reads it). */
export function applyBlack(on: boolean, root: HTMLElement = document.documentElement): void {
  if (on) root.dataset['black'] = ''; else delete root.dataset['black'];
  try { if (on) localStorage.setItem(BLACK_KEY, '1'); else localStorage.removeItem(BLACK_KEY); } catch { /* this page only */ }
}

export const BLACK_STORAGE_KEY = BLACK_KEY;

const LIFT_KEY = 'gom-dark-lift';
/** How near the pair's own dark a dark page is, in percent (100: its own; less is nearer black); the stylesheet's `--lift` has the same default. */
export const LIFT_DEFAULT = 72;
export const LIFT_MIN = 40;
export const LIFT_MAX = 100;

const clampLift = (n: number): number => Math.min(LIFT_MAX, Math.max(LIFT_MIN, Math.round(n)));

/** This device's dark depth (a slider in Settings); the default when none was chosen. */
export function storedLift(): number {
  try { const n = Number(localStorage.getItem(LIFT_KEY)); return localStorage.getItem(LIFT_KEY) === null || !Number.isFinite(n) ? LIFT_DEFAULT : clampLift(n); } catch { return LIFT_DEFAULT; }
}

/** Draws dark pages at this depth now; `keep` also remembers it for this device (theme-init.js reads it before the next first paint). */
export function applyLift(percent: number, keep = true, root: HTMLElement = document.documentElement): void {
  const n = clampLift(percent);
  root.style.setProperty('--lift', `${n}%`);
  if (keep) { try { localStorage.setItem(LIFT_KEY, String(n)); } catch { /* this page only */ } }
}

export const LIFT_STORAGE_KEY = LIFT_KEY;
