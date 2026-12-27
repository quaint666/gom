/** When the bar that says there is no connection is drawn. */
import { describe, expect, it } from 'vitest';
import { createOfflineBar } from '../Scripts/chat/offline.js';

function bar() {
  const waits: { ms: number; fn: () => void }[] = [];
  let offline = true;
  let draws = 0;
  const made = createOfflineBar({ set: (fn, ms) => waits.push({ ms, fn }), clear: () => undefined }, () => offline, () => { draws++; });
  return { made, waits, online: () => { offline = false; }, draws: () => draws };
}

describe('the bar that says there is no connection', () => {
  it('PLT-5: waits one second before it shows, however often the page draws meanwhile, and then stays', () => {
    const t = bar();
    expect(t.made.due()).toBe(false);
    expect(t.made.due()).toBe(false);
    expect(t.waits.map((w) => w.ms)).toEqual([1000]);
    t.waits[0]!.fn();
    expect(t.draws()).toBe(1);
    expect(t.made.due()).toBe(true);
    expect(t.made.due()).toBe(true);
    expect(t.waits).toHaveLength(1);
  });

  it('PLT-5: is gone once the connection is back', () => {
    const t = bar();
    t.made.due();
    t.waits[0]!.fn();
    t.online();
    expect(t.made.due()).toBe(false);
  });
});
