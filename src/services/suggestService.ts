/**
 * Payee suggestions from your own history (spec C3): the category you usually use for a payee,
 * with the reason, and quick completions of payees you've typed before.
 */
import { normalizePayee, pickSuggestion, suggestionReason, type PayeeStat, type Suggestion } from '../domain/suggest';
import type { Db } from '../db/types';

export type SuggestKind = 'expense' | 'income';

/** Uncategorised is never suggested: it's where unknowns go, not a habit. */
export function uncategorisedId(db: Db): string | null {
  return db.get<{ id: string }>("SELECT id FROM categories WHERE kind = 'expense' AND parent_id IS NULL AND name = 'Uncategorised'")?.id ?? null;
}

/** Category usage per normalised payee, for every live row of a kind (used by imports). */
export function allPayeeStats(db: Db, kind: SuggestKind): Map<string, PayeeStat[]> {
  const rows = db.all<{ p: string; category_id: string; n: number; d: string }>(
    `SELECT coalesce(nullif(trim(payee), ''), description) AS p, category_id, count(*) AS n, max(date) AS d
     FROM transactions
     WHERE deleted_at IS NULL AND type = ? AND category_id IS NOT NULL AND coalesce(nullif(trim(payee), ''), description) IS NOT NULL
     GROUP BY p, category_id`,
    [kind],
  );
  const out = new Map<string, PayeeStat[]>();
  for (const r of rows) {
    const key = normalizePayee(r.p);
    if (!key) continue;
    const list = out.get(key) ?? [];
    const same = list.find((s) => s.categoryId === r.category_id);
    if (same) {
      same.count += r.n;
      if (r.d > same.lastDate) same.lastDate = r.d;
    } else list.push({ categoryId: r.category_id, count: r.n, lastDate: r.d });
    out.set(key, list);
  }
  return out;
}

export interface CategorySuggestion extends Suggestion {
  categoryName: string;
  reason: string;
}

/** The usual category for what's typed in the payee/note field, or null if there's no clear habit. */
export function suggestCategory(db: Db, text: string, kind: SuggestKind): CategorySuggestion | null {
  const key = normalizePayee(text);
  if (key.length < 2) return null;
  const like = `%${key.split(' ').map((w) => w.replace(/[\\%_]/g, (m) => `\\${m}`)).join('%')}%`;
  const rows = db.all<{ p: string; category_id: string; n: number; d: string }>(
    `SELECT coalesce(nullif(trim(payee), ''), description) AS p, category_id, count(*) AS n, max(date) AS d
     FROM transactions
     WHERE deleted_at IS NULL AND type = ? AND category_id IS NOT NULL
       AND lower(coalesce(nullif(trim(payee), ''), description)) LIKE ? ESCAPE '\\'
     GROUP BY p, category_id`,
    [kind, like],
  );
  const stats: PayeeStat[] = [];
  for (const r of rows) {
    if (normalizePayee(r.p) !== key) continue;
    const same = stats.find((s) => s.categoryId === r.category_id);
    if (same) same.count += r.n;
    else stats.push({ categoryId: r.category_id, count: r.n, lastDate: r.d });
  }
  const unc = uncategorisedId(db);
  const s = pickSuggestion(stats, new Set(unc ? [unc] : []));
  if (!s) return null;
  const cat = db.get<{ name: string }>('SELECT name FROM categories WHERE id = ? AND archived_at IS NULL', [s.categoryId]);
  if (!cat) return null;
  return { ...s, categoryName: cat.name, reason: suggestionReason(s, text) };
}

/** Earlier payees/notes starting with what's typed, most used first ("Sunny" → "Sunny Corner Bakery"). */
export function payeeCompletions(db: Db, prefix: string, kind: SuggestKind, limit = 3): string[] {
  const typed = normalizePayee(prefix);
  if (typed.length < 2) return [];
  const like = `${prefix.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const rows = db.all<{ p: string; n: number; d: string }>(
    `SELECT coalesce(nullif(trim(payee), ''), description) AS p, count(*) AS n, max(date) AS d
     FROM transactions
     WHERE deleted_at IS NULL AND type = ? AND coalesce(nullif(trim(payee), ''), description) LIKE ? ESCAPE '\\'
     GROUP BY p`,
    [kind, like],
  );
  // Spelling variants of one payee merge; the most-used spelling is shown.
  const groups = new Map<string, { n: number; d: string; best: { p: string; n: number } }>();
  for (const r of rows) {
    const key = normalizePayee(r.p);
    const g = groups.get(key);
    if (!g) groups.set(key, { n: r.n, d: r.d, best: { p: r.p.trim(), n: r.n } });
    else {
      g.n += r.n;
      if (r.d > g.d) g.d = r.d;
      if (r.n > g.best.n) g.best = { p: r.p.trim(), n: r.n };
    }
  }
  return [...groups]
    .filter(([key]) => key !== typed)
    .sort(([, a], [, b]) => b.n - a.n || (a.d < b.d ? 1 : -1))
    .slice(0, limit)
    .map(([, g]) => g.best.p);
}
