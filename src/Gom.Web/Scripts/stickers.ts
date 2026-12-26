import { EMOJI_GROUPS } from './emoji-data.js';
import type { Strings } from './strings/vi.js';
/** A pack: its key (its name is the emoji group's, in the string tables) and its stickers. */
export interface StickerPack { key: keyof Strings['emojiGroups']; codes: readonly string[] }

/**
 * A sticker's code: the emoji's code points in hex, each at least four digits (as Noto names its files), without the variation selector
 * (U+FE0F). 😀 is 1f600, ❤️ 2764, #️⃣ 0023_20e3.
 */
export const stickerCode = (emoji: string): string =>
  [...emoji].map((c) => c.codePointAt(0)!).filter((c) => c !== 0xfe0f).map((c) => c.toString(16).padStart(4, '0')).join('_');

/**
 * Stickers accepted (one sent before still draws) but not offered in the panel, as they would show the same picture twice. From Noto
 * Emoji's own tables (commit 99701e0): `emoji_aliases.txt` draws the first eight flags with another region's flag ("two United States");
 * `unknown_flag_aliases.txt` lists the next five as flags Noto explicitly omits (its font draws an unknown flag), where the pictures here
 * were local or unofficial ones. The man and the woman astronaut are the same picture as the astronaut, the one offered. Their pictures
 * stay in wwwroot/stickers, so the server still accepts them.
 */
export const NOT_OFFERED: readonly string[] = [
  '1f1e7_1f1fb',   // BV: the same picture as NO
  '1f1e8_1f1f5',   // CP: the same picture as FR
  '1f1e9_1f1ec',   // DG: the same picture as IO
  '1f1ea_1f1e6',   // EA: the same picture as ES
  '1f1ed_1f1f2',   // HM: the same picture as AU
  '1f1f2_1f1eb',   // MF: the same picture as FR
  '1f1f8_1f1ef',   // SJ: the same picture as NO
  '1f1fa_1f1f2',   // UM: the same picture as US
  '1f1e7_1f1f1',   // BL
  '1f1e7_1f1f6',   // BQ
  '1f1f2_1f1f6',   // MQ
  '1f1f7_1f1ea',   // RE
  '1f1f9_1f1eb',   // TF
  '1f468_200d_1f680',   // man astronaut: the same picture as the astronaut (1f9d1_200d_1f680)
  '1f469_200d_1f680',   // woman astronaut: the same
];

/**
 * The stickers: one for each emoji of the emoji panel (Scripts/emoji-data.ts, the one list both come from), in the same groups and
 * order, less NOT_OFFERED. Each is a still Noto Emoji picture (Google, Apache License 2.0; the flags from its waved flags), unchanged,
 * served from /stickers/<code>.svg; `node fetch-stickers.mjs` fetches a missing one. The server accepts exactly the pictures there
 * (Chat/Stickers.cs), and a code never leaves once sent: an old message must still draw.
 */
export const STICKER_PACKS: readonly StickerPack[] = EMOJI_GROUPS.map((g) => ({
  key: g.key,
  codes: g.list.split(' ').map(stickerCode).filter((code) => !NOT_OFFERED.includes(code)),
}));

/** Every sticker, pack after pack. */
export const STICKERS: readonly string[] = STICKER_PACKS.flatMap((p) => p.codes);

/** One of the owner's stickers (Chat/StickerPacks.cs): "c-" and its id, its picture from the server. */
export const CUSTOM_STICKER = /^c-[0-9a-f]{32}$/;
export const isCustomSticker = (code: string): boolean => CUSTOM_STICKER.test(code);

export const stickerUrl = (code: string): string => isCustomSticker(code) ? `/api/stickers/${code.slice(2)}` : `/stickers/${code}.svg`;

/** The emoji a sticker shows, for a screen reader ("Gửi nhãn dán 😂"). */
export const stickerName = (code: string): string => isCustomSticker(code) ? '' : String.fromCodePoint(...code.split('_').map((p) => parseInt(p, 16)));

/** How long a pack taken out of the panel can be brought back, before the server is told. */
export const PACK_UNDO_MS = 5000;

/** The stickers this device sent last, newest first, kept in this browser's storage. */
const RECENT_KEY = 'gom-stickers-recent';
export const RECENT_STICKERS_MAX = 8;

export function recentStickers(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((c): c is string => typeof c === 'string' && (STICKERS.includes(c) || isCustomSticker(c))).slice(0, RECENT_STICKERS_MAX) : [];
  } catch { return []; }
}

export function rememberSticker(code: string): void {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([code, ...recentStickers().filter((c) => c !== code)].slice(0, RECENT_STICKERS_MAX))); } catch { /* just not remembered */ }
}
