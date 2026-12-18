import { describe, expect, it, vi } from 'vitest';
import { createNoteBook } from '../src/notes.js';

const note = () => ({ close: vi.fn() });

describe('the notifications on screen', () => {
  it('PLT-12: keeps one per conversation: a new one closes the one before', () => {
    const book = createNoteBook<ReturnType<typeof note>>();
    const [first, second, other] = [note(), note(), note()];
    book.put('a', first);
    book.put('b', other);
    book.put('a', second);
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(second.close).not.toHaveBeenCalled();
    expect(other.close).not.toHaveBeenCalled();
    expect(book.count()).toBe(2);
  });

  it('PLT-12: forgets a notification that was clicked or went away, but never a newer one in its place', () => {
    const book = createNoteBook<ReturnType<typeof note>>();
    const [old, current] = [note(), note()];
    book.put('a', old);
    book.put('a', current);
    book.forget('a', old);   // the old one's "closed" arrives late
    expect(book.count()).toBe(1);
    book.forget('a', current);
    expect(book.count()).toBe(0);
  });

  it('NOT-9: closes a conversation\'s notification when it is looked at, and all of them when asked', () => {
    const book = createNoteBook<ReturnType<typeof note>>();
    const [a, b, c] = [note(), note(), note()];
    book.put('a', a); book.put('b', b); book.put('c', c);
    book.clear('a');
    expect(a.close).toHaveBeenCalledTimes(1);
    book.clear('missing');
    book.clearAll();
    expect(b.close).toHaveBeenCalledTimes(1);
    expect(c.close).toHaveBeenCalledTimes(1);
    expect(a.close).toHaveBeenCalledTimes(1);
    expect(book.count()).toBe(0);
  });
});
