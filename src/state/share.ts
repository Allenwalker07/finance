/**
 * Structural sharing for live query results: returns `next`, except that every part deeply equal to
 * the same part of `prev` is replaced by `prev`'s object. If nothing changed, `prev` itself comes
 * back, so React can skip the re-render; unchanged rows keep their identity, so memoised rows skip too.
 * Only plain arrays and objects are walked (rows from SQLite, query results); anything else is
 * compared with Object.is.
 */
export function shareEqual<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) return next;
  if (Array.isArray(prev) && Array.isArray(next)) {
    let same = prev.length === next.length;
    const out = next.map((v, i) => {
      const s = shareEqual(prev[i], v);
      if (s !== prev[i]) same = false;
      return s;
    });
    return (same ? prev : out) as T;
  }
  if (isPlain(prev) && isPlain(next)) {
    const prevKeys = Object.keys(prev);
    const keys = Object.keys(next);
    let same = prevKeys.length === keys.length;
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      const s = shareEqual(prev[k], next[k]);
      if (!(k in prev) || s !== prev[k]) same = false;
      out[k] = s;
    }
    return (same ? prev : Object.assign(Object.create(Object.getPrototypeOf(next)), out)) as T;
  }
  return next;
}

function isPlain(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null; // node:sqlite rows have a null prototype
}
