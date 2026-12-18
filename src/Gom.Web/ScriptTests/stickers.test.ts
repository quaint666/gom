import { beforeEach, describe, expect, it } from 'vitest';
import { EMOJI_GROUPS } from '../Scripts/emoji-data.js';
import { NOT_OFFERED, STICKER_PACKS, STICKERS, recentStickers, rememberSticker, stickerCode, stickerName, isCustomSticker, stickerUrl } from '../Scripts/stickers.js';
import { vi } from '../Scripts/strings/vi.js';

/** Every sticker picture's text, by its code. */
const PICTURES = new Map(Object.entries(import.meta.glob('../wwwroot/stickers/*.svg', { query: '?raw', import: 'default', eager: true }))
  .map(([file, svg]) => [file.slice(file.lastIndexOf('/') + 1, -'.svg'.length), svg]));

describe('stickers', () => {
  beforeEach(() => localStorage.clear());

  it('MED-17: are one for each emoji, in the emoji panel\'s nine groups and order, less the fifteen not offered (the same picture as another)', () => {
    expect(STICKERS).toHaveLength(1834);
    expect(new Set(STICKERS).size).toBe(1834);
    expect(STICKER_PACKS.map((p) => vi.emojiGroups[p.key])).toEqual(['Mặt cười', 'Con người', 'Động vật và thiên nhiên', 'Đồ ăn và thức uống',
      'Du lịch và địa điểm', 'Hoạt động', 'Đồ vật', 'Biểu tượng', 'Cờ']);
    EMOJI_GROUPS.forEach((g, i) => expect(STICKER_PACKS[i]!.codes, g.key).toEqual(g.list.split(' ').map(stickerCode).filter((c) => !NOT_OFFERED.includes(c))));
  });

  it('MED-17: have a picture each, and every picture is a sticker offered or one of the fifteen still accepted (the server takes the pictures as its list)', () => {
    const pictures = [...PICTURES.keys()].sort();
    expect(pictures).toHaveLength(1849);
    expect(pictures).toEqual([...STICKERS, ...NOT_OFFERED].sort());
  });

  it('MED-25: never offer two stickers with the same picture, and each flag Noto draws with another region\'s is hidden behind that one', () => {
    const picture = (code: string) => PICTURES.get(code)!;
    const seen = new Map<string, string>();
    const shared = STICKERS.flatMap((code) => { const svg = picture(code); const other = seen.get(svg); seen.set(svg, code); return other === undefined ? [] : [`${other} = ${code}`]; });
    expect(shared).toEqual([]);
    // Noto Emoji's emoji_aliases.txt (commit 99701e0): each region it draws with another region's flag, and that region.
    const aliases = [['1f1e7_1f1fb', '1f1f3_1f1f4'], ['1f1e8_1f1f5', '1f1eb_1f1f7'], ['1f1e9_1f1ec', '1f1ee_1f1f4'], ['1f1ea_1f1e6', '1f1ea_1f1f8'],
      ['1f1ed_1f1f2', '1f1e6_1f1fa'], ['1f1f2_1f1eb', '1f1eb_1f1f7'], ['1f1f8_1f1ef', '1f1f3_1f1f4'], ['1f1fa_1f1f2', '1f1fa_1f1f8']] as const;
    for (const [alias, target] of aliases) {
      expect(NOT_OFFERED, alias).toContain(alias);
      expect(STICKERS, target).toContain(target);
      expect(picture(alias), alias).toBe(picture(target));
    }
  });

  it('MED-25: are coded by code points in hex, four digits at least, without the variation selector', () => {
    expect(stickerCode('😀')).toBe('1f600');
    expect(stickerCode('❤️')).toBe('2764');
    expect(stickerCode('#️⃣')).toBe('0023_20e3');
    expect(stickerCode('🏳️‍🌈')).toBe('1f3f3_200d_1f308');
  });

  it('MED-11: still has every sticker that was ever offered, so a message already sent still draws', () => {
    const first48 = ['1f600', '1f604', '1f606', '1f605', '1f602', '1f923', '1f60a', '1f607', '1f609', '1f60d', '1f970', '1f618',
      '1f60b', '1f61c', '1f92a', '1f917', '1f92d', '1f914', '1f644', '1f60f', '1f634', '1f60e', '1f973', '1f97a',
      '1f622', '1f62d', '1f631', '1f633', '1f621', '1f624', '1f92f', '1f912', '1f44d', '1f44f', '1f64f', '1f44b',
      '1f4aa', '1f91d', '2764', '1f494', '1f525', '1f389', '1f382', '1f381', '1f339', '1f4af', '1f415', '1f98b'];
    for (const code of first48) expect(STICKERS, code).toContain(code);
  });

  it('MED-25: are named by the emoji they show', () => {
    expect(stickerName('1f602')).toBe('😂');
    expect(stickerName('2764')).toBe('❤');
    expect(stickerName('1f1fb_1f1f3')).toBe('🇻🇳');
  });

  it('MED-25: have every flag of the emoji list but the thirteen flags not offered, in Unicode\'s order, and England\'s fits the database column (48)', () => {
    const flags = STICKER_PACKS.find((p) => p.key === 'flags')!.codes;
    expect(flags).toHaveLength(256);
    expect(NOT_OFFERED).toHaveLength(15);
    for (const code of NOT_OFFERED) expect(STICKERS, code).not.toContain(code);
    expect(flags).toContain('1f1fa_1f1f8');      // the United States, once
    expect(flags).not.toContain('1f1fa_1f1f2');  // the U.S. Outlying Islands, the same picture
    expect(flags[0]).toBe('1f3c1');
    expect(flags).toContain('1f1fb_1f1f3');
    expect(flags).toContain('1f3f4_e0067_e0062_e0065_e006e_e0067_e007f');
    expect(Math.max(...STICKERS.map((c) => c.length))).toBeLessThanOrEqual(48);
  });

  it('MED-24: forget a sticker no longer offered from "Gần đây"', () => {
    rememberSticker('1f1fa_1f1f2');
    rememberSticker('1f1fa_1f1f8');
    expect(recentStickers()).toEqual(['1f1fa_1f1f8']);
  });

  it('MED-24: remember at most 8 sent last, newest first, and ignore anything else found in storage', () => {
    for (const code of STICKERS.slice(0, 10)) rememberSticker(code);
    expect(recentStickers()).toEqual(STICKERS.slice(2, 10).reverse());
    localStorage.setItem('gom-stickers-recent', JSON.stringify(['1f602', 'evil', 5, '../x']));
    expect(recentStickers()).toEqual(['1f602']);
    localStorage.setItem('gom-stickers-recent', '{not json');
    expect(recentStickers()).toEqual([]);
  });

  it("MED-24: draw the owner's stickers from the server, unnamed, and remember them among those sent lately", () => {
    const code = 'c-0f8fad5bd9cb469fa16570867728950e';
    expect(isCustomSticker(code)).toBe(true);
    expect(isCustomSticker('c-../../x')).toBe(false);
    expect(isCustomSticker('1f602')).toBe(false);
    expect(stickerUrl(code)).toBe('/api/stickers/0f8fad5bd9cb469fa16570867728950e');
    expect(stickerUrl('1f602')).toBe('/stickers/1f602.svg');
    expect(stickerName(code)).toBe('');
    rememberSticker(code);
    expect(recentStickers()[0]).toBe(code);
  });
});
