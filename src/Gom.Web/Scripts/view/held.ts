/**
 * State a page draws from. Writing to it says so, and the page draws itself again: no part has to ask. An object is made to tell in
 * place (each of its names, and of what hangs from it), so it stays the same object and a comparison by identity still holds. Only plain
 * objects, the items of a list and what goes into a held map or set are followed; a list is replaced, never pushed to.
 */
export interface Held {
  /** One value, read and written as `.value`. */
  <T>(initial: T): { value: T };
  /** Makes an object tell of writes to it, where it is. A name it does not have yet must be listed in `also`. */
  object<T>(value: T, also?: readonly string[]): T;
  map<K, V>(): Map<K, V>;
  set<T>(): Set<T>;
}

export function createHeld(changed: () => void): Held {
  const following = new WeakSet<object>();

  function follow<T>(value: T, also: readonly string[] = []): T {
    if (value === null || typeof value !== 'object' || following.has(value)) return value;
    if (Array.isArray(value)) { for (const item of value) follow(item); return value; }
    if (Object.getPrototypeOf(value) !== Object.prototype) return value;
    following.add(value);
    const target = value as Record<string, unknown>;
    for (const name of new Set([...Object.keys(target), ...also])) {
      let now = follow(target[name]);
      Object.defineProperty(target, name, {
        enumerable: true, configurable: true,
        get: () => now,
        set: (next: unknown) => { if (Object.is(next, now)) return; now = follow(next); changed(); },
      });
    }
    return value;
  }

  class HeldMap<K, V> extends Map<K, V> {
    override set(key: K, value: V): this {
      if (this.has(key) && Object.is(this.get(key), value)) return this;
      super.set(key, follow(value));
      changed();
      return this;
    }
    override delete(key: K): boolean { const had = super.delete(key); if (had) changed(); return had; }
    override clear(): void { if (this.size === 0) return; super.clear(); changed(); }
  }

  class HeldSet<T> extends Set<T> {
    override add(value: T): this { if (!this.has(value)) { super.add(value); changed(); } return this; }
    override delete(value: T): boolean { const had = super.delete(value); if (had) changed(); return had; }
    override clear(): void { if (this.size === 0) return; super.clear(); changed(); }
  }

  return Object.assign(<T>(initial: T): { value: T } => follow({ value: initial }), {
    object: follow,
    map: <K, V>(): Map<K, V> => new HeldMap<K, V>(),
    set: <T>(): Set<T> => new HeldSet<T>(),
  });
}
