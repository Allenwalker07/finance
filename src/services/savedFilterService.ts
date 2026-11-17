/**
 * Activity filters, and saved filters ("Food this month", "Over ₹500"). A saved filter stores
 * the choices, not dates, so "This month" keeps meaning the current month.
 */
import type { TxType } from '../domain/ledger';
import { periodFor, previousPeriod, type ISODate } from '../domain/period';
import type { Db } from '../db/types';
import type { ActivityFilter } from './activityQueries';
import { audit, ValidationError, type Ctx } from './context';

export type RangeChoice = 'all' | 'this-month' | 'last-month' | 'custom';

export interface FilterState {
  search: string;
  types: TxType[];
  accountId: string | null;
  categoryId: string | null;
  tagId: string | null;
  minAmount: number | null;
  maxAmount: number | null;
  range: RangeChoice;
  from: ISODate | null;
  to: ISODate | null;
}

export const EMPTY_FILTER: FilterState = {
  search: '',
  types: [],
  accountId: null,
  categoryId: null,
  tagId: null,
  minAmount: null,
  maxAmount: null,
  range: 'all',
  from: null,
  to: null,
};

/** How many filters (beyond the search text) are on, for the "Filters · 2" button. */
export function activeFilterCount(f: FilterState): number {
  return [f.types.length > 0, f.accountId, f.categoryId, f.tagId, f.minAmount != null || f.maxAmount != null, f.range !== 'all'].filter(Boolean).length;
}

export function resolveFilter(f: FilterState, today: ISODate, startDay: number): ActivityFilter {
  const out: ActivityFilter = {
    search: f.search || undefined,
    types: f.types.length ? f.types : undefined,
    accountId: f.accountId ?? undefined,
    categoryId: f.categoryId ?? undefined,
    tagId: f.tagId ?? undefined,
    minAmount: f.minAmount ?? undefined,
    maxAmount: f.maxAmount ?? undefined,
  };
  if (f.range === 'this-month' || f.range === 'last-month') {
    const cur = periodFor(today, startDay);
    const p = f.range === 'this-month' ? cur : previousPeriod(cur, startDay);
    out.from = p.start;
    out.to = p.end;
  } else if (f.range === 'custom') {
    out.from = f.from ?? undefined;
    out.to = f.to ?? undefined;
  }
  return out;
}

export interface SavedFilter {
  id: string;
  name: string;
  filter: FilterState;
}

export function listSavedFilters(db: Db): SavedFilter[] {
  return db
    .all<{ id: string; name: string; filter_json: string }>('SELECT id, name, filter_json FROM saved_filters ORDER BY created_at')
    .map((r) => {
      let filter: FilterState = EMPTY_FILTER;
      try {
        filter = { ...EMPTY_FILTER, ...JSON.parse(r.filter_json) };
      } catch {
        // A damaged row shows as an empty filter rather than breaking Activity.
      }
      return { id: r.id, name: r.name, filter };
    });
}

/** Save the current filter under a name; saving an existing name replaces it. */
export function saveFilter(ctx: Ctx, name: string, filter: FilterState): string {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!clean) throw new ValidationError(['Give the filter a name']);
  return ctx.db.transaction((db) => {
    const existing = db.get<{ id: string; filter_json: string }>('SELECT id, filter_json FROM saved_filters WHERE name = ? COLLATE NOCASE', [clean]);
    const json = JSON.stringify(filter);
    if (existing) {
      db.run('UPDATE saved_filters SET name = ?, filter_json = ? WHERE id = ?', [clean, json, existing.id]);
      audit(db, ctx, 'saved_filter', existing.id, 'update', JSON.parse(existing.filter_json), filter);
      return existing.id;
    }
    const id = ctx.newId();
    db.run('INSERT INTO saved_filters (id, name, filter_json, created_at) VALUES (?, ?, ?, ?)', [id, clean, json, ctx.now()]);
    audit(db, ctx, 'saved_filter', id, 'create', null, { name: clean, filter });
    return id;
  });
}

export function deleteSavedFilter(ctx: Ctx, id: string): void {
  ctx.db.transaction((db) => {
    const row = db.get<{ name: string; filter_json: string }>('SELECT name, filter_json FROM saved_filters WHERE id = ?', [id]);
    if (!row) return;
    db.run('DELETE FROM saved_filters WHERE id = ?', [id]);
    audit(db, ctx, 'saved_filter', id, 'delete', { name: row.name, filter: JSON.parse(row.filter_json) }, null);
  });
}
