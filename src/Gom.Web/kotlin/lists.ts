// The fixed lists the pages have, as Kotlin: the values are read from the pages' own modules, so there is no second copy.
import { EMOJI_GROUPS } from '../Scripts/emoji-data.js';
import { AS_WRITTEN } from '../Scripts/keys/recovery.js';
import { STICKER_PACKS } from '../Scripts/stickers.js';
import { LIFT_DEFAULT, LIFT_MAX, LIFT_MIN, PALETTES, PATTERNS } from '../Scripts/theme.js';
import { file, quoted } from './write.js';

/** A list written as one string cut at its spaces: hundreds of separate literals would not fit in one JVM method. */
const spaced = (items: readonly string[]): string => `${quoted(items.join(' '))}.split(" ")`;
const group = (key: string, items: readonly string[]): string => `        Group(${quoted(key)}, ${spaced(items)}),`;

export function kotlinLists(): string {
  return file('Scripts/theme.ts, emoji-data.ts and stickers.ts', [
    '/** A group of emoji or stickers. Its name is in the words, under the same key (emojiGroups). */',
    'class Group(val key: String, val items: List<String>)',
    '',
    'object Lists {',
    `    val palettes: List<String> = ${spaced(PALETTES)}`,
    `    val patterns: List<String> = ${spaced(PATTERNS)}`,
    '',
    '    /** A recovery key exactly as Gom writes it, which is never sent as a password (E2E-18). */',
    `    const val RECOVERY_KEY_AS_WRITTEN = ${quoted(AS_WRITTEN.source)}`,
    '',
    '    /** The dark depth slider, in percent. */',
    `    const val LIFT_DEFAULT = ${LIFT_DEFAULT}`,
    `    const val LIFT_MIN = ${LIFT_MIN}`,
    `    const val LIFT_MAX = ${LIFT_MAX}`,
    '',
    '    val emojiGroups: List<Group> = listOf(',
    ...EMOJI_GROUPS.map((g) => group(g.key, g.list.split(' '))),
    '    )',
    '',
    '    /** The stickers the panel offers, by code (/stickers/<code>.svg). */',
    '    val stickerPacks: List<Group> = listOf(',
    ...STICKER_PACKS.map((p) => group(p.key, p.codes)),
    '    )',
    '}',
    '',
  ].join('\n'));
}
