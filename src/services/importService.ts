/**
 * CSV/XLSX import (spec §3, Phase 3). Two steps:
 * 1. `planImport` — read-only. Resolves accounts and categories, suggests categories for unknown
 *    rows from payee history, flags duplicates and errors, and totals everything for the preview.
 * 2. `commitImport` — writes every ready row in ONE SQLite transaction (all or nothing), tagged
 *    with an import batch so the whole import can be undone.
 *
 * Rows dated before an account's opening balance date go to that account's archived "history"
 * account, which is excluded from the combined total: they count in their month's spending and
 * reports, but can't change today's balance (which the opening balance already reflects).
 */
import {
  checkFileTotal,
  duplicateKey,
  markDuplicates,
  ruleForSourceCategory,
  sourceKey,
  type CategoryTarget,
  type ImportRow,
  type ParsedSheet,
  type Preset,
  type RowKind,
  type TotalCheck,
} from '../domain/importer';
import type { Paise } from '../domain/money';
import { normalizePayee, pickSuggestion } from '../domain/suggest';
import type { Db } from '../db/types';
import { createAccount, listAccounts, setAccountArchived, updateAccount, type AccountRow } from './accountService';
import { audit, NotFoundError, ValidationError, type Ctx } from './context';
import { allPayeeStats, uncategorisedId } from './suggestService';
import { ensureTags } from './tagService';
import { createTx, deleteTx } from './transactionService';

export type CategoryChoice = { kind: 'expense' | 'income'; categoryId: string } | { kind: 'auto' } | { kind: 'skip' };

export interface ImportOptions {
  fileName: string;
  fileSha256: string;
  /** Source account text → app account id. The key '' is used for rows without an account. */
  accounts?: Record<string, string>;
  /** Source category key → what to do with its rows. */
  categories?: Record<string, CategoryChoice>;
  includeDuplicates?: boolean;
}

export interface SourceCategory {
  key: string;
  /** As written in the file. */
  label: string;
  /** Kind given by the file's type column, if any. */
  fileKind: RowKind | null;
  count: number;
  total: Paise;
  choice: CategoryChoice;
  defaultChoice: CategoryChoice;
  /** Why the default is what it is, when that isn't obvious. */
  note: string | null;
}

export interface SourceAccount {
  key: string;
  label: string;
  count: number;
  accountId: string | null;
  guessed: boolean;
  /** Rows dated before the chosen account's opening balance date. */
  historyCount: number;
}

export type RowStatus = 'ready' | 'duplicate' | 'error' | 'skipped';

export interface PlannedRow {
  row: ImportRow;
  status: RowStatus;
  kind: RowKind | null;
  categoryId: string | null;
  categoryReason: 'mapped' | 'suggested' | 'fallback' | null;
  suggestion: { count: number; total: number } | null;
  accountId: string | null;
  toAccountId: string | null;
  intoHistory: boolean;
  duplicate: boolean;
  tags: string[];
  errors: string[];
}

export interface ImportPlan {
  options: ImportOptions;
  preset: Preset;
  sheet: ParsedSheet;
  rows: PlannedRow[];
  sources: SourceCategory[];
  sourceAccounts: SourceAccount[];
  counts: Record<RowStatus, number>;
  ready: { count: number; expenses: Paise; moneyIn: Paise; transfers: Paise; history: number; suggested: number; fallback: number; firstDate: string | null; lastDate: string | null };
  totalCheck: TotalCheck;
  previousImport: { at: string; fileName: string } | null;
}

export const PRESET_LABEL: Record<Preset, string> = {
  template: 'Finance import template',
  'expense-sheet': 'Expense sheet (date, place, amount, category)',
  generic: 'Spreadsheet',
};

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

type Cat = { id: string; kind: 'expense' | 'income'; name: string; parent_id: string | null; parent_name: string | null };

function loadCategories(db: Db): Cat[] {
  return db.all<Cat>(
    `SELECT c.id, c.kind, c.name, c.parent_id, p.name AS parent_name FROM categories c
     LEFT JOIN categories p ON p.id = c.parent_id WHERE c.archived_at IS NULL`,
  );
}

function findCategory(cats: Cat[], kind: 'expense' | 'income', parent: string, child?: string | null): Cat | null {
  const eq = (a: string | null, b: string) => (a ?? '').toLowerCase().trim() === b.toLowerCase().trim();
  const top = cats.find((c) => c.kind === kind && !c.parent_id && eq(c.name, parent));
  if (!child) return top ?? cats.find((c) => c.kind === kind && eq(c.name, parent)) ?? null; // a subcategory named directly
  return cats.find((c) => c.kind === kind && c.parent_id && eq(c.parent_name, parent) && eq(c.name, child)) ?? top ?? null;
}

function resolveTarget(cats: Cat[], t: CategoryTarget): CategoryChoice | null {
  if (t.kind === 'auto') return { kind: 'auto' };
  const c = findCategory(cats, t.kind, t.parent, t.child);
  return c ? { kind: t.kind, categoryId: c.id } : null;
}

function categoryKeyFor(preset: Preset, r: ImportRow): string {
  if (preset !== 'template') return sourceKey(r.sourceCategory);
  if (r.kind === 'transfer') return 'transfer:';
  return `${r.kind ?? ''}:${sourceKey(r.sourceCategory)}${r.sourceSubcategory ? ` › ${sourceKey(r.sourceSubcategory)}` : ''}`;
}

function defaultChoiceFor(preset: Preset, r: ImportRow, cats: Cat[]): { choice: CategoryChoice; note: string | null } {
  if (r.kind === 'transfer') return { choice: { kind: 'auto' }, note: null };
  if (preset === 'template' && r.sourceCategory) {
    const kind = r.kind === 'income' ? 'income' : 'expense';
    const c = findCategory(cats, kind, r.sourceCategory, r.sourceSubcategory);
    if (c) return { choice: { kind, categoryId: c.id }, note: null };
    return { choice: { kind: 'auto' }, note: `No ${kind} category called "${r.sourceCategory}"` };
  }
  if (!r.sourceCategory) return { choice: { kind: 'auto' }, note: null };
  const rule = ruleForSourceCategory(r.sourceCategory);
  const resolved = resolveTarget(cats, rule.target);
  if (resolved) return { choice: resolved, note: rule.target.kind === 'auto' && sourceKey(r.sourceCategory) !== 'UNKNOWN' ? 'No matching category' : null };
  return { choice: { kind: 'auto' }, note: 'Its usual category no longer exists' };
}

/** Best-effort match of a source account ("HDFC  1234") to an app account ("HDFC"). */
function guessAccount(label: string, accounts: AccountRow[]): AccountRow | null {
  const l = label.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!l) return null;
  return (
    accounts.find((a) => a.name.toLowerCase().trim() === l) ??
    accounts.find((a) => l.includes(a.name.toLowerCase().trim()) || a.name.toLowerCase().includes(l)) ??
    accounts.find((a) => a.name.toLowerCase().split(/\s+/)[0] === l.split(' ')[0]) ??
    null
  );
}

function existingDuplicateKeys(db: Db, from: string, to: string): Map<string, number> {
  const rows = db.all<{ date: string; type: RowKind; amount: number; p: string | null }>(
    `SELECT date, type, amount, coalesce(nullif(trim(payee), ''), description) AS p FROM transactions
     WHERE deleted_at IS NULL AND type IN ('expense','income','transfer') AND date BETWEEN ? AND ?`,
    [from, to],
  );
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = duplicateKey(r.date, r.type, r.amount, r.p);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

export function planImport(db: Db, sheet: ParsedSheet, options: ImportOptions): ImportPlan {
  const cats = loadCategories(db);
  const accounts = listAccounts(db);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const uncId = uncategorisedId(db);
  const otherIncomeId = findCategory(cats, 'income', 'Other income')?.id ?? null;

  // Source categories, with defaults and overrides.
  const sources = new Map<string, SourceCategory>();
  for (const r of sheet.rows) {
    const key = categoryKeyFor(sheet.preset, r);
    let s = sources.get(key);
    if (!s) {
      const d = defaultChoiceFor(sheet.preset, r, cats);
      const label = r.kind === 'transfer' ? 'Transfers' : [r.sourceCategory, r.sourceSubcategory].filter(Boolean).join(' › ') || '(no category)';
      s = { key, label, fileKind: r.kind, count: 0, total: 0, defaultChoice: d.choice, choice: options.categories?.[key] ?? d.choice, note: d.note };
      sources.set(key, s);
    }
    s.count++;
    s.total += r.amount ?? 0;
  }

  // Source accounts.
  const fallbackAccount = accounts[0] ?? null;
  const sourceAccounts = new Map<string, SourceAccount>();
  const accountFor = (label: string | null): string | null => {
    const key = (label ?? '').trim();
    let sa = sourceAccounts.get(key);
    if (!sa) {
      const chosen = options.accounts?.[key];
      const guess = chosen ? null : guessAccount(key, accounts) ?? fallbackAccount;
      sa = { key, label: key || '(no account column)', count: 0, accountId: chosen && byId.has(chosen) ? chosen : (guess?.id ?? null), guessed: !chosen, historyCount: 0 };
      sourceAccounts.set(key, sa);
    }
    sa.count++;
    return sa.accountId;
  };

  // Payee habits: the app's history plus rows in this file that already have a category.
  const stats = { expense: allPayeeStats(db, 'expense'), income: allPayeeStats(db, 'income') };
  const kindOf = (r: ImportRow, choice: CategoryChoice): RowKind => (r.kind === 'transfer' ? 'transfer' : choice.kind === 'income' || choice.kind === 'expense' ? choice.kind : (r.kind ?? 'expense'));
  for (const r of sheet.rows) {
    const choice = sources.get(categoryKeyFor(sheet.preset, r))!.choice;
    if (r.errors.length || (choice.kind !== 'expense' && choice.kind !== 'income')) continue;
    const key = normalizePayee(r.payee ?? r.note);
    if (!key) continue;
    const map = stats[choice.kind];
    const list = map.get(key) ?? [];
    const same = list.find((x) => x.categoryId === choice.categoryId);
    if (same) same.count++;
    else list.push({ categoryId: choice.categoryId, count: 1, lastDate: r.date ?? '' });
    map.set(key, list);
  }

  const dates = sheet.rows.map((r) => r.date).filter((d): d is string => !!d).sort();
  const existing = dates.length ? existingDuplicateKeys(db, dates[0], dates[dates.length - 1]) : new Map<string, number>();

  const planned: PlannedRow[] = sheet.rows.map((r) => {
    const choice = sources.get(categoryKeyFor(sheet.preset, r))!.choice;
    const kind = kindOf(r, choice);
    const errors = [...r.errors];
    const accountId = accountFor(r.sourceAccount);
    const toAccountId = kind === 'transfer' ? (r.sourceToAccount ? accountFor(r.sourceToAccount) : null) : null;
    if (!accountId) errors.push('Choose an account for this row');
    if (kind === 'transfer') {
      if (!toAccountId) errors.push('A transfer needs a "to account"');
      else if (toAccountId === accountId) errors.push('A transfer needs two different accounts');
    }
    const acc = accountId ? byId.get(accountId) : undefined;
    const intoHistory = !!(acc && r.date && r.date < acc.opening_date);
    if (kind === 'transfer' && intoHistory) errors.push(`Transfers dated before ${acc!.name}'s opening balance (${acc!.opening_date}) can't be imported`);

    let categoryId: string | null = null;
    let categoryReason: PlannedRow['categoryReason'] = null;
    let suggestion: PlannedRow['suggestion'] = null;
    if (kind !== 'transfer' && choice.kind !== 'skip') {
      if (choice.kind === 'auto') {
        const s = pickSuggestion(stats[kind].get(normalizePayee(r.payee ?? r.note)) ?? [], new Set(uncId ? [uncId] : []));
        if (s) {
          categoryId = s.categoryId;
          categoryReason = 'suggested';
          suggestion = { count: s.count, total: s.total };
        } else {
          categoryId = kind === 'income' ? otherIncomeId : uncId;
          categoryReason = 'fallback';
        }
      } else {
        categoryId = choice.categoryId;
        categoryReason = 'mapped';
      }
      if (!categoryId) errors.push('No category available for this row');
    }
    const tags = [...new Set([...r.tags, ...(sheet.preset === 'template' ? [] : ruleForSourceCategory(r.sourceCategory).tags)])];
    const status: RowStatus = errors.length ? 'error' : choice.kind === 'skip' && kind !== 'transfer' ? 'skipped' : 'ready';
    return { row: r, status, kind, categoryId, categoryReason, suggestion, accountId, toAccountId, intoHistory, duplicate: false, tags, errors };
  });

  // Duplicates among rows that would otherwise be imported.
  const candidates = planned.filter((p) => p.status === 'ready');
  const dup = markDuplicates(candidates.map((p) => duplicateKey(p.row.date!, p.kind!, p.row.amount!, p.row.payee ?? p.row.note)), existing);
  candidates.forEach((p, i) => {
    p.duplicate = dup[i];
    if (dup[i] && !options.includeDuplicates) p.status = 'duplicate';
  });

  for (const p of planned) {
    if (p.status === 'ready' && p.intoHistory) {
      const sa = [...sourceAccounts.values()].find((s) => s.accountId === p.accountId && s.key === (p.row.sourceAccount ?? '').trim());
      if (sa) sa.historyCount++;
    }
  }

  const counts: Record<RowStatus, number> = { ready: 0, duplicate: 0, error: 0, skipped: 0 };
  const ready = { count: 0, expenses: 0, moneyIn: 0, transfers: 0, history: 0, suggested: 0, fallback: 0, firstDate: null as string | null, lastDate: null as string | null };
  for (const p of planned) {
    counts[p.status]++;
    if (p.status !== 'ready') continue;
    ready.count++;
    if (p.kind === 'expense') ready.expenses += p.row.amount!;
    else if (p.kind === 'income') ready.moneyIn += p.row.amount!;
    else ready.transfers += p.row.amount!;
    if (p.intoHistory) ready.history++;
    if (p.categoryReason === 'suggested') ready.suggested++;
    if (p.categoryReason === 'fallback') ready.fallback++;
    const d = p.row.date!;
    if (!ready.firstDate || d < ready.firstDate) ready.firstDate = d;
    if (!ready.lastDate || d > ready.lastDate) ready.lastDate = d;
  }

  const prev = db.get<{ created_at: string; file_name: string }>(
    'SELECT created_at, file_name FROM import_batches WHERE file_sha256 = ? AND undone_at IS NULL ORDER BY created_at DESC LIMIT 1',
    [options.fileSha256],
  );

  return {
    options,
    preset: sheet.preset,
    sheet,
    rows: planned,
    sources: [...sources.values()].sort((a, b) => b.count - a.count),
    sourceAccounts: [...sourceAccounts.values()],
    counts,
    ready,
    totalCheck: checkFileTotal(sheet),
    previousImport: prev ? { at: prev.created_at, fileName: prev.file_name } : null,
  };
}

// ---------------------------------------------------------------------------
// Committing and undoing
// ---------------------------------------------------------------------------

/** The archived, excluded-from-total account that holds imported rows from before `real` opened. */
function ensureHistoryAccount(ctx: Ctx, db: Db, real: AccountRow, earliest: string): string {
  const existing = db.get<AccountRow>('SELECT * FROM accounts WHERE history_of = ?', [real.id]);
  if (existing) {
    if (existing.archived_at) setAccountArchived(ctx, existing.id, false);
    if (earliest < existing.opening_date) updateAccount(ctx, existing.id, { openingDate: earliest });
    return existing.id;
  }
  return createAccount(ctx, {
    name: `${real.name} · history`,
    type: real.type,
    openingBalance: 0,
    openingDate: earliest,
    includeInTotal: false,
    historyOf: real.id,
  });
}

/**
 * Write every ready row in one transaction. If anything fails (a row the services reject,
 * a crash), nothing is written. Returns the batch id for undo.
 */
export function commitImport(ctx: Ctx, plan: ImportPlan): { batchId: string; created: number } {
  const rows = plan.rows.filter((p) => p.status === 'ready');
  if (rows.length === 0) throw new ValidationError(['There are no rows ready to import']);
  return ctx.db.transaction((db) => {
    const batchId = ctx.newId();
    db.run('INSERT INTO import_batches (id, file_name, file_sha256, preset, row_count, created_at) VALUES (?,?,?,?,?,?)', [
      batchId, plan.options.fileName, plan.options.fileSha256, plan.preset, rows.length, ctx.now(),
    ]);

    const history = new Map<string, string>();
    const earliest = new Map<string, string>();
    for (const p of rows) if (p.intoHistory && (!earliest.has(p.accountId!) || p.row.date! < earliest.get(p.accountId!)!)) earliest.set(p.accountId!, p.row.date!);
    for (const [realId, date] of earliest) {
      const real = db.get<AccountRow>('SELECT * FROM accounts WHERE id = ?', [realId]);
      if (!real) throw new NotFoundError('Account');
      history.set(realId, ensureHistoryAccount(ctx, db, real, date));
    }

    for (const p of rows) {
      const id = ctx.newId();
      createTx(ctx, {
        id,
        type: p.kind!,
        date: p.row.date!,
        amount: p.row.amount!,
        accountId: p.intoHistory ? history.get(p.accountId!)! : p.accountId,
        toAccountId: p.kind === 'transfer' ? p.toAccountId : null,
        categoryId: p.kind === 'transfer' ? null : p.categoryId,
        payee: p.row.payee,
        description: p.row.note,
        importBatchId: batchId,
      });
      for (const tagId of ensureTags(db, ctx, p.tags)) db.run('INSERT INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?)', [id, tagId]);
    }

    for (const id of history.values()) setAccountArchived(ctx, id, true);
    audit(db, ctx, 'import_batch', batchId, 'create', null, {
      fileName: plan.options.fileName,
      preset: plan.preset,
      rows: rows.length,
      expenses: plan.ready.expenses,
      moneyIn: plan.ready.moneyIn,
      historyRows: plan.ready.history,
    });
    return { batchId, created: rows.length };
  });
}

/** Undo a whole import: its rows move to Recently deleted (each can still be restored there). */
export function undoImport(ctx: Ctx, batchId: string): number {
  return ctx.db.transaction((db) => {
    const batch = db.get<{ undone_at: string | null }>('SELECT undone_at FROM import_batches WHERE id = ?', [batchId]);
    if (!batch) throw new NotFoundError('Import');
    const ids = db.all<{ id: string }>('SELECT id FROM transactions WHERE import_batch_id = ? AND deleted_at IS NULL', [batchId]);
    for (const { id } of ids) deleteTx(ctx, id);
    db.run('UPDATE import_batches SET undone_at = ? WHERE id = ?', [ctx.now(), batchId]);
    audit(db, ctx, 'import_batch', batchId, 'delete', { rows: ids.length }, null);
    return ids.length;
  });
}

export interface ImportBatchRow {
  id: string;
  file_name: string;
  preset: Preset;
  row_count: number;
  created_at: string;
  undone_at: string | null;
  live: number;
}

export function listImports(db: Db): ImportBatchRow[] {
  return db.all<ImportBatchRow>(
    `SELECT b.*, (SELECT count(*) FROM transactions t WHERE t.import_batch_id = b.id AND t.deleted_at IS NULL) AS live
     FROM import_batches b ORDER BY b.created_at DESC`,
  );
}
