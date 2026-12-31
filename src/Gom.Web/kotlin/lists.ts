// The fixed lists the pages have, as Kotlin: the values are read from the pages' own modules, so there is no second copy.
import { APP_FILE_ENDINGS } from '../Scripts/appfiles.js';
import { RECENT_EMOJI_MAX } from '../Scripts/emoji.js';
import { EMOJI_GROUPS } from '../Scripts/emoji-data.js';
import { ALPHABET, AS_WRITTEN } from '../Scripts/keys/recovery.js';
import { ANSWER_LABEL, ASK_LABEL, LINK_POLL_MS, PREFIX as LINK_CODE_PREFIX, SHOWN_PREFIX } from '../Scripts/link/code.js';
import { CUSTOM_STICKER, PACK_UNDO_MS, RECENT_STICKERS_MAX, STICKER_PACKS } from '../Scripts/stickers.js';
import { LIFT_DEFAULT, LIFT_MAX, LIFT_MIN, PALETTES, PATTERNS } from '../Scripts/theme.js';
import { SOUND_SPEEDS, VOICE_RATE, VOICE_SECONDS } from '../Scripts/voice.js';
import { file, quoted } from './write.js';

/** A list written as one string cut at its spaces: hundreds of separate literals would not fit in one JVM method. */
const spaced = (items: readonly string[]): string => `${quoted(items.join(' '))}.split(" ")`;
const group = (key: string, items: readonly string[]): string => `        Group(${quoted(key)}, ${spaced(items)}),`;

export function kotlinLists(): string {
  return file('Scripts/theme.ts, emoji-data.ts, stickers.ts, voice.ts and appfiles.ts', [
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
    '    /** The letters a recovery key is written in (Crockford base 32). */',
    `    const val RECOVERY_ALPHABET = ${quoted(ALPHABET)}`,
    '',
    "    /** How a new device's linking code begins, then a computer's, and how often the answer is asked for. */",
    `    const val LINK_CODE_PREFIX = ${quoted(LINK_CODE_PREFIX)}`,
    `    const val LINK_SHOWN_PREFIX = ${quoted(SHOWN_PREFIX)}`,
    `    const val LINK_POLL_MS = ${LINK_POLL_MS}L`,
    '',
    "    /** What each stamp of a scanned computer's code begins with. */",
    `    const val LINK_ASK_LABEL = ${quoted(ASK_LABEL)}`,
    `    const val LINK_ANSWER_LABEL = ${quoted(ANSWER_LABEL)}`,
    '',
    '    /** The dark depth slider, in percent. */',
    `    const val LIFT_DEFAULT = ${LIFT_DEFAULT}`,
    `    const val LIFT_MIN = ${LIFT_MIN}`,
    `    const val LIFT_MAX = ${LIFT_MAX}`,
    '',
    '    /** The longest voice message, in seconds, and its samples a second. */',
    `    const val VOICE_SECONDS = ${VOICE_SECONDS}`,
    `    const val VOICE_RATE = ${VOICE_RATE}`,
    '',
    '    /** The speeds a sound goes round. */',
    `    val soundSpeeds: List<Float> = listOf(${SOUND_SPEEDS.map((s) => `${s}f`).join(', ')})`,
    '',
    '    /** The endings of the files that install or run something (MED-7). */',
    `    val appFileEndings: List<String> = ${spaced(APP_FILE_ENDINGS)}`,
    '',
    '    val emojiGroups: List<Group> = listOf(',
    ...EMOJI_GROUPS.map((g) => group(g.key, g.list.split(' '))),
    '    )',
    '',
    '    /** The stickers the panel offers, by code (/stickers/<code>.svg). */',
    '    val stickerPacks: List<Group> = listOf(',
    ...STICKER_PACKS.map((p) => group(p.key, p.codes)),
    '    )',
    '',
    "    /** A sticker of someone's own making: \"c-\" and its id. */",
    `    const val CUSTOM_STICKER = ${quoted(CUSTOM_STICKER.source)}`,
    '',
    '    /** How many of the stickers and emoji used lately are kept (MED-41). */',
    `    const val RECENT_STICKERS_MAX = ${RECENT_STICKERS_MAX}`,
    `    const val RECENT_EMOJI_MAX = ${RECENT_EMOJI_MAX}`,
    '',
    '    /** How long a pack taken out of the panel can be brought back. */',
    `    const val PACK_UNDO_MS = ${PACK_UNDO_MS}L`,
    '}',
    '',
  ].join('\n'));
}
