/**
 * Payee → category suggestions learned from history (spec C3). A suggestion always carries its
 * reason ("based on 6 of 7 'Swiggy' entries") and never overrides a category the user picked.
 */

/** "  Sunny  Corner BAKERY. " → "sunny corner bakery". Used to match the same payee across entries. */
export function normalizePayee(s: string | null | undefined): string {
  return (s ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,;:-]+|[\s.,;:-]+$/g, '')
    .trim();
}

export interface PayeeStat {
  categoryId: string;
  count: number;
  /** Latest date this payee was filed under the category; breaks ties toward recent habits. */
  lastDate: string;
}

export interface Suggestion {
  categoryId: string;
  /** Entries for this payee filed under the suggested category. */
  count: number;
  /** All earlier entries for this payee. */
  total: number;
}

/**
 * The most common category for a payee, if it's a clear habit: it must cover more than half
 * of the payee's earlier entries. Ties go to the most recently used category.
 */
export function pickSuggestion(stats: readonly PayeeStat[], excludeIds: ReadonlySet<string> = new Set()): Suggestion | null {
  const usable = stats.filter((s) => !excludeIds.has(s.categoryId) && s.count > 0);
  const total = usable.reduce((n, s) => n + s.count, 0);
  if (total === 0) return null;
  const best = [...usable].sort((a, b) => b.count - a.count || (a.lastDate < b.lastDate ? 1 : -1))[0];
  if (best.count * 2 <= total) return null;
  return { categoryId: best.categoryId, count: best.count, total };
}

/** "based on 6 'Swiggy' entries" or "based on 5 of 7 'Swiggy' entries". */
export function suggestionReason(s: Suggestion, payee: string): string {
  const n = s.count === s.total ? `${s.count}` : `${s.count} of ${s.total}`;
  return `based on ${n} '${payee.trim()}' ${s.total === 1 ? 'entry' : 'entries'}`;
}
