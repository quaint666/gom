import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../Scripts/api.js';
import { KEEP_NEWEST, TRIM_SLACK, trimmedToNewest } from '../Scripts/chat/trim.js';

const many = (n: number): ChatMessage[] => Array.from({ length: n }, (_, i) => ({
  id: `id${i + 1}`, seq: i + 1, conversationId: 'c', clientId: `cl${i + 1}`, sender: { id: 'u', displayName: 'U' }, body: `m${i + 1}`, createdAt: '2026-12-10T10:00:00Z',
}));

describe('trimmedToNewest', () => {
  it('MSG-39: writes out its limits: 300 kept, trimmed 100 past that', () => {
    expect(KEEP_NEWEST).toBe(300);
    expect(TRIM_SLACK).toBe(100);
  });

  it('MSG-39: leaves a thread alone until it is 100 past what it keeps', () => {
    expect(trimmedToNewest(many(0))).toBeNull();
    expect(trimmedToNewest(many(300))).toBeNull();
    expect(trimmedToNewest(many(400))).toBeNull();
  });

  it('MSG-39: keeps the newest 300 once it is past that, without changing what it was given', () => {
    const all = many(401);
    const kept = trimmedToNewest(all)!;
    expect(kept).toHaveLength(300);
    expect(kept[0]!.seq).toBe(102);
    expect(kept.at(-1)!.seq).toBe(401);
    expect(all).toHaveLength(401);
  });
});
