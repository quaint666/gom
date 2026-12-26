/**
 * Mentions in an encrypted chat (MSG-23): the ids and "@all" travel readably beside the words, where the server cannot check them
 * against what was written, so this device does, once it has opened the words. The rule is the server's for readable ones.
 */

/** Whether the words have "@name" in them, not run into the word before or after, capitals ignored. */
export const written = (words: string, name: string): boolean => name !== ''
  && new RegExp(`(?<![\\p{L}\\p{N}_])@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu').test(words);

/** The message's mentions without those of this person, or of everyone, that its words do not hold; `words` null: not opened. */
export function heldMentions<T extends { mentions?: string[] | null; mentionsAll?: boolean }>(message: T, words: string | null,
  me: { id: string; displayName: string } | null): T {
  const out = { ...message };
  if (out.mentionsAll === true && (words === null || !written(words, 'all'))) delete out.mentionsAll;
  if (me !== null && out.mentions?.includes(me.id) && (words === null || !written(words, me.displayName)))
    out.mentions = out.mentions.filter((id) => id !== me.id);
  return out;
}
