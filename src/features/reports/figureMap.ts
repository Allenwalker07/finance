/**
 * Every tappable figure on Home and Reports, with the drill-down `Figure` behind it. Screens use
 * these for their onPress, and tests/services/drilldown.test.ts proves each drill-down's rows sum
 * to the value shown (CLAUDE.md rule 9). No React here, so tests can import it.
 */
import type { SpendingAllowance } from '../../domain/budget';
import type { OtherBucket } from '../../domain/ledger';
import { addDays } from '../../domain/period';
import type { Figure } from '../../domain/summary';
import type { HomeSummary } from '../../services/homeQueries';
import type { PlanLine, PlanView } from '../../services/planQueries';
import type { MonthReportView } from '../../services/reportQueries';

export interface ShownFigure {
  key: string;
  label: string;
  value: number;
  figure: Figure;
}

export const BUCKET_LABEL: Record<OtherBucket, string> = {
  openingBalances: 'Opening balances added',
  adjustments: 'Balance adjustments',
  lent: 'Lent to people',
  borrowed: 'Borrowed',
  repaymentsIn: 'Repayments received',
  repaymentsOut: 'Repayments made',
  writeOffs: 'Written off',
  splitsAndShared: 'Split and shared bills',
  excludedAccounts: 'In accounts outside your total',
};

/** A budget line's spending, and for the current month the two parts of its allowance. */
function budgetLineFigures(l: PlanLine): ShownFigure[] {
  const out: ShownFigure[] = [{ key: `budget:${l.key}`, label: `${l.name}: spent`, value: l.spent, figure: l.spentFigure }];
  if (l.allowance && l.allowanceFigures)
    out.push(
      { key: `budget-before:${l.key}`, label: `${l.name}: spent before today`, value: l.allowance.spentBeforeToday, figure: l.allowanceFigures.before },
      { key: `budget-today:${l.key}`, label: `${l.name}: spent today`, value: l.allowance.spentToday, figure: l.allowanceFigures.today },
    );
  return out;
}

/** Safe to spend from spending accounts: the start-of-day balance and today's money out. */
function spendingFigures(s: SpendingAllowance | null): ShownFigure[] {
  if (!s) return [];
  return [
    { key: 'spending-start', label: 'Spending accounts at the start of today', value: s.startBalance, figure: s.startFigure },
    { key: 'spending-out', label: 'Money out of spending accounts today', value: s.outToday, figure: s.outFigure },
  ];
}

export function planFigures(p: PlanView): ShownFigure[] {
  const out = [...spendingFigures(p.spending), ...[p.total, ...p.byType, ...p.categories].flatMap((l) => (l ? budgetLineFigures(l) : []))];
  if (p.projection.ready)
    out.push(
      { key: 'projection:spent', label: 'Spent so far', value: p.projection.spent, figure: p.projection.spentFigure },
      { key: 'projection:everyday', label: 'Everyday spending', value: p.projection.everydaySpent, figure: p.projection.everydayFigure },
    );
  return out;
}

export function homeFigures(h: HomeSummary): ShownFigure[] {
  const P = { start: h.period.start, end: h.period.end };
  return [
    ...spendingFigures(h.spending),
    ...(h.budget ? budgetLineFigures(h.budget) : []),
    { key: 'combined', label: 'Combined balance', value: h.combined, figure: { kind: 'balance', lessMinimums: true } },
    ...h.accounts.map((a) => ({ key: `account:${a.id}`, label: a.name, value: a.balance, figure: { kind: 'balance', accountId: a.id } as Figure })),
    { key: 'income', label: 'Income this month', value: h.income, figure: { kind: 'income', ...P } },
    { key: 'expenses', label: 'Spent this month', value: h.expenses, figure: { kind: 'expenses', ...P } },
    { key: 'net', label: 'Net this month', value: h.netCashFlow, figure: { kind: 'net', ...P } },
    ...h.topCategories.map((c, i) => ({
      key: `cat:${i}`,
      label: c.name,
      value: c.amount,
      figure: (c.categoryId
        ? { kind: 'expenses', ...P, categoryId: c.categoryId }
        : { kind: 'expenses', ...P, excludeTopCategoryIds: h.topCategories.filter((x) => x.categoryId).map((x) => x.categoryId) }) as Figure,
    })),
  ];
}

export function reportFigures(v: MonthReportView): ShownFigure[] {
  const { period, summary: s } = v.report;
  const P = { start: period.start, end: period.end };
  const out: ShownFigure[] = [
    { key: 'opening', label: 'Opening balance', value: s.openingCombined, figure: { kind: 'balance', asOf: addDays(period.start, -1) } },
    { key: 'income', label: 'Income', value: s.income, figure: { kind: 'income', ...P } },
    { key: 'expenses', label: 'Expenses', value: s.expenses, figure: { kind: 'expenses', ...P } },
    { key: 'net', label: 'Net cash flow', value: s.netCashFlow, figure: { kind: 'net', ...P } },
    { key: 'other', label: 'Other money movements', value: s.otherMovements, figure: { kind: 'other', ...P } },
    { key: 'closing', label: 'Closing balance', value: s.closingCombined, figure: { kind: 'balance', asOf: period.end } },
  ];
  for (const [bucket, value] of Object.entries(s.otherBreakdown) as [OtherBucket, number][])
    out.push({ key: `other:${bucket}`, label: BUCKET_LABEL[bucket], value, figure: { kind: 'other', ...P, bucket } });
  for (const c of v.report.categories) {
    const name = (c.categoryId && v.categories.get(c.categoryId)?.name) || 'No category';
    out.push({ key: `cat:${c.categoryId}`, label: name, value: c.amount, figure: c.categoryId ? { kind: 'expenses', ...P, categoryId: c.categoryId } : { kind: 'expenses', ...P, excludeTopCategoryIds: v.report.categories.filter((x) => x.categoryId).map((x) => x.categoryId) } });
    for (const ch of c.children) {
      if (!ch.categoryId || ch.categoryId === c.categoryId || c.children.length < 2) continue;
      out.push({ key: `sub:${ch.categoryId}`, label: v.categories.get(ch.categoryId)?.name ?? '', value: ch.amount, figure: { kind: 'expenses', ...P, categoryId: ch.categoryId } });
    }
  }
  for (const l of v.budgets) out.push(...budgetLineFigures(l));
  const sc = v.report.spendClass;
  out.push(
    { key: 'essential', label: 'Essential', value: sc.essential, figure: { kind: 'expenses', ...P, spendClass: 'essential' } },
    { key: 'non_essential', label: 'Non-essential', value: sc.non_essential, figure: { kind: 'expenses', ...P, spendClass: 'non_essential' } },
  );
  if (sc.refunds !== 0) out.push({ key: 'refunds', label: 'Refunds', value: sc.refunds, figure: { kind: 'expenses', ...P, spendClass: 'refunds' } });
  for (const d of v.report.daily) if (d.expenses !== 0) out.push({ key: `day:${d.date}`, label: d.date, value: d.expenses, figure: { kind: 'expenses', ...P, day: d.date } });
  for (const a of v.accounts) {
    out.push(
      { key: `acc-open:${a.id}`, label: `${a.name} opening`, value: a.opening, figure: { kind: 'balance', accountId: a.id, asOf: addDays(period.start, -1) } },
      { key: `acc-close:${a.id}`, label: `${a.name} closing`, value: a.closing, figure: { kind: 'balance', accountId: a.id, asOf: period.end } },
    );
    const row = s.accounts.find((x) => x.accountId === a.id)!;
    for (const flow of ['income', 'expenses', 'transfersIn', 'transfersOut', 'other'] as const)
      if (row[flow] !== 0) out.push({ key: `acc-${flow}:${a.id}`, label: `${a.name} ${flow}`, value: row[flow], figure: { kind: 'account', accountId: a.id, flow, ...P } });
  }
  return out;
}

/** Title for the drill-down screen. */
export function figureTitle(f: Figure, names: { category?: (id: string) => string | undefined; account?: (id: string) => string | undefined } = {}): string {
  const month = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  switch (f.kind) {
    case 'income':
      return `Income · ${month(f.start)}`;
    case 'net':
      return `Net cash flow · ${month(f.start)}`;
    case 'other':
      return `${f.bucket ? BUCKET_LABEL[f.bucket] : 'Other money movements'} · ${month(f.start)}`;
    case 'expenses': {
      if (f.day) return `Spent on ${day(f.day)}`;
      const what = f.categoryId
        ? (names.category?.(f.categoryId) ?? 'Category')
        : f.spendClass
          ? { essential: 'Essential spending', non_essential: 'Non-essential spending', refunds: 'Refunds' }[f.spendClass]
          : f.excludeTopCategoryIds
            ? 'No category' // every category but the named ones: what's left has none
            : 'Expenses';
      return `${what} · ${month(f.start)}`;
    }
    case 'balance': {
      const who = f.accountId ? (names.account?.(f.accountId) ?? 'Account') : f.accountIds ? 'Spending accounts' : 'Combined balance';
      return f.asOf ? `${who} · end of ${day(f.asOf)}` : f.startOf ? `${who} · start of ${day(f.startOf)}` : who;
    }
    case 'outflow':
      return `Money out of spending accounts · ${day(f.day)}`;
    case 'account':
      return `${names.account?.(f.accountId) ?? 'Account'} · ${{ income: 'income', expenses: 'expenses', transfersIn: 'transfers in', transfersOut: 'transfers out', other: 'other movements' }[f.flow]}`;
  }
}
