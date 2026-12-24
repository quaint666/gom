/**
 * Whether a field on the page is being filled in, so that a reload by itself would lose it: the focused one with text in it, or one
 * typed in earlier that still holds text (a field only filled in by the page does not count). The message field does not count
 * (`data-kept`): its words are kept across a reload.
 */
export function watchFields(doc: Document): () => boolean {
  const TYPES = ['text', 'search', 'password', 'email', 'url', 'tel', 'number', 'date'];
  const isField = (el: unknown): el is HTMLInputElement | HTMLTextAreaElement =>
    el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TYPES.includes(el.type));
  const holds = (el: unknown): boolean => isField(el) && !el.hasAttribute('data-kept') && el.value !== '';
  doc.addEventListener('input', (e) => { if (isField(e.target)) e.target.dataset['typed'] = ''; }, true);
  return () => holds(doc.activeElement) || [...doc.querySelectorAll('[data-typed]')].some(holds);
}
