import { describe, expect, it, vi } from 'vitest';
import { createHeld } from '../Scripts/view/held.js';

/** State a page draws from says when it is written, so no part has to ask for a drawing. */
describe('state a page draws from', () => {
  // no requirement: how the pages know to draw again
  it('says so for a write to a value, or to a name anywhere under it, and not for the same value again', () => {
    const changed = vi.fn();
    const card = createHeld(changed)<{ busy: boolean; who: { name: string }; rows: { seen: boolean }[] } | null>(null);
    const chosen = { busy: false, who: { name: 'Lan' }, rows: [{ seen: false }] };

    card.value = chosen;
    expect(card.value).toBe(chosen);   // the same object, so a comparison by identity still holds
    chosen.busy = true;
    chosen.who.name = 'Minh';
    chosen.rows[0]!.seen = true;
    expect(changed).toHaveBeenCalledTimes(4);

    chosen.busy = true;
    card.value = chosen;
    expect(changed).toHaveBeenCalledTimes(4);
  });

  // no requirement: how the pages know to draw again
  it('says so for a change to a held map or set, and only when there is one', () => {
    const changed = vi.fn();
    const held = createHeld(changed);
    const map = held.map<string, { count: number }>(), set = held.set<string>();

    map.set('a', { count: 1 });
    map.get('a')!.count = 2;
    set.add('a');
    set.add('a');
    map.delete('none');
    expect(changed).toHaveBeenCalledTimes(3);

    map.delete('a');
    set.clear();
    set.clear();
    expect(changed).toHaveBeenCalledTimes(5);
  });
});
