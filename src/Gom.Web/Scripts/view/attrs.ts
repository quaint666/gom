/**
 * Preact writes a name the element has as a property, not an attribute. For these two that goes wrong: `spellcheck` and `autocorrect` are
 * words ("false", "off") in the markup, but booleans as properties, and the word "off" is true. A ref sets them as attributes, as
 * lit-html did, once, when the field is made.
 */
export const noSpellcheck = (el: Element | null): void => { el?.setAttribute('spellcheck', 'false'); };
export const noCorrection = (el: Element | null): void => { el?.setAttribute('autocorrect', 'off'); el?.setAttribute('spellcheck', 'false'); };
