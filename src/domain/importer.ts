/**
 * Turning a spreadsheet (CSV or XLSX, already read into a grid of cells) into candidate
 * transactions. Pure: no database. The import service resolves accounts and categories,
 * finds duplicates against existing data and writes everything in one transaction.
 *
 * Supported layouts (docs/IMPORT.md):
 * - "template": the app's own template, `date,type,amount,account,category,subcategory,payee,note,tags`.
 * - "expense-sheet": Alex's monthly sheets, `DATE,[TIME],PLACE,AMOUNT,[ACCOUNT],CATEGORY` with
 *   free-text categories such as "TAXI SPLIT"; "CREDIT" rows are money coming back in.
 * - "generic": anything else with recognisable date and amount headers.
 */
import { parseAmount, type Paise } from './money';
import { addDays, isValidDate, makeDate, type ISODate } from './period';
import { normalizePayee } from './suggest';

export type Cell = string | number | { date: ISODate } | null;
export type Grid = Cell[][];

export type ColumnRole =
  | 'date'
  | 'type'
  | 'amount'
  | 'debit'
  | 'credit'
  | 'account'
  | 'toAccount'
  | 'category'
  | 'subcategory'
  | 'payee'
  | 'note'
  | 'tags';

const HEADERS: Record<ColumnRole, string[]> = {
  date: ['date', 'txn date', 'transaction date', 'value date'],
  type: ['type', 'kind'],
  amount: ['amount', 'amt', 'amount (inr)', 'amount (₹)', 'amount inr', 'inr'],
  debit: ['debit', 'withdrawal', 'withdrawal amt', 'paid out', 'money out'],
  credit: ['credit', 'deposit', 'deposit amt', 'paid in', 'money in'],
  account: ['account', 'account name', 'from account', 'bank'],
  toAccount: ['to account', 'to_account', 'transfer to'],
  category: ['category'],
  subcategory: ['subcategory', 'sub category', 'sub-category'],
  payee: ['payee', 'place', 'merchant', 'paid to', 'name'],
  note: ['note', 'notes', 'description', 'remarks', 'narration', 'details'],
  tags: ['tags', 'tag'],
};

export type Preset = 'template' | 'expense-sheet' | 'generic';
export type RowKind = 'expense' | 'income' | 'transfer';

export interface ImportRow {
  /** 1-based row number in the file, for messages ("row 63"). */
  line: number;
  date: ISODate | null;
  /** Set only when the file has a type column; otherwise the category decides. */
  kind: RowKind | null;
  amount: Paise | null;
  payee: string | null;
  note: string | null;
  sourceAccount: string | null;
  sourceToAccount: string | null;
  sourceCategory: string | null;
  sourceSubcategory: string | null;
  tags: string[];
  errors: string[];
}

export interface ParsedSheet {
  preset: Preset;
  /** 1-based line of the header row (title rows above it are skipped). */
  headerLine: number;
  headers: string[];
  columns: Partial<Record<ColumnRole, number>>;
  rows: ImportRow[];
  /** A "TOTAL" row in the file, kept to cross-check the rows. */
  fileTotal: { line: number; amount: Paise } | null;
}

export class ImportFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportFormatError';
  }
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

function cellText(c: Cell): string {
  if (c == null) return '';
  if (typeof c === 'object') return c.date;
  return String(c).trim();
}

const normHeader = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[:*]$/, '').trim();

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Dates are read day-first, as written in India: 05/04/26 is 5 April 2026. Also accepts ISO
 * (2026-04-05), month names (5 Apr 2026, 05-Apr-26), Excel date cells and Excel serial numbers.
 */
export function parseImportDate(c: Cell): ISODate | null {
  if (c == null) return null;
  if (typeof c === 'object') return isValidDate(c.date) ? c.date : null;
  if (typeof c === 'number') {
    // Excel serial day numbers (1900 system); only plausible modern dates.
    if (!Number.isInteger(c) || c < 20000 || c > 80000) return null;
    return addDays('1899-12-30', c);
  }
  const s = c.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (m) return valid(year(m[3]), +m[2], +m[1]);
  m = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{2}|\d{4})$/.exec(s);
  if (m) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
    return mo ? valid(year(m[3]), mo, +m[1]) : null;
  }
  return null;
}

const year = (y: string) => (y.length === 2 ? 2000 + +y : +y);

function valid(y: number, m: number, d: number): ISODate | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = makeDate(y, m, d);
  return isValidDate(iso) ? iso : null;
}

/** Exact paise from a cell: "₹1,250.50", "(250)", "-250", or a spreadsheet number. Null when empty. */
export function parseImportAmount(c: Cell): { ok: true; value: Paise } | { ok: false; error: string } | null {
  if (c == null || (typeof c === 'string' && c.trim() === '')) return null;
  if (typeof c === 'object') return { ok: false, error: 'Amount is a date' };
  let s: string;
  if (typeof c === 'number') {
    if (!Number.isFinite(c)) return { ok: false, error: 'Amount is not a number' };
    // Spreadsheet numbers are binary floats; accept them only when they are whole paise.
    const fixed = c.toFixed(2);
    if (Math.abs(Number(fixed) - c) > 1e-9 * Math.max(1, Math.abs(c))) return { ok: false, error: 'Amount has more than 2 decimal places' };
    s = fixed;
  } else {
    s = c.replace(/^(rs\.?|inr)\s*/i, '').replace(/,/g, '').trim();
    const paren = /^\((.*)\)$/.exec(s);
    if (paren) s = `-${paren[1]}`;
  }
  const r = parseAmount(s);
  return r.ok ? { ok: true, value: r.value } : { ok: false, error: r.error };
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

function detectColumns(row: Cell[]): Partial<Record<ColumnRole, number>> {
  const cols: Partial<Record<ColumnRole, number>> = {};
  row.forEach((c, i) => {
    const h = normHeader(cellText(c));
    if (!h) return;
    for (const role of Object.keys(HEADERS) as ColumnRole[]) {
      if (cols[role] === undefined && HEADERS[role].includes(h)) {
        cols[role] = i;
        return;
      }
    }
  });
  return cols;
}

const TOTAL_RE = /^(grand\s+)?totals?$/i;

export function parseSheet(grid: Grid): ParsedSheet {
  let headerIdx = -1;
  let columns: Partial<Record<ColumnRole, number>> = {};
  for (let i = 0; i < Math.min(grid.length, 15); i++) {
    const cols = detectColumns(grid[i] ?? []);
    if (cols.date !== undefined && (cols.amount !== undefined || cols.debit !== undefined || cols.credit !== undefined)) {
      headerIdx = i;
      columns = cols;
      break;
    }
  }
  if (headerIdx < 0)
    throw new ImportFormatError('No header row found. The file needs at least a "date" column and an "amount" column (see the import template).');

  const preset: Preset =
    columns.type !== undefined ? 'template' : columns.payee !== undefined && columns.category !== undefined ? 'expense-sheet' : 'generic';
  const get = (row: Cell[], role: ColumnRole): Cell => (columns[role] === undefined ? null : (row[columns[role]!] ?? null));
  const text = (row: Cell[], role: ColumnRole) => cellText(get(row, role)) || null;

  const rows: ImportRow[] = [];
  let fileTotal: ParsedSheet['fileTotal'] = null;
  for (let i = headerIdx + 1; i < grid.length; i++) {
    const raw = grid[i] ?? [];
    if (raw.every((c) => cellText(c) === '')) continue;
    const line = i + 1;
    if (raw.slice(0, 2).some((c) => TOTAL_RE.test(cellText(c)))) {
      const amt = parseImportAmount(get(raw, 'amount'));
      if (amt?.ok) fileTotal = { line, amount: amt.value };
      continue;
    }
    const errors: string[] = [];
    const date = parseImportDate(get(raw, 'date'));
    if (!date) errors.push(text(raw, 'date') ? `Date "${text(raw, 'date')}" isn't a date (use DD/MM/YYYY)` : 'Date is missing');

    let kind: RowKind | null = null;
    if (columns.type !== undefined) {
      const t = (text(raw, 'type') ?? '').toLowerCase();
      if (t === 'expense' || t === 'income' || t === 'transfer') kind = t;
      else errors.push(t ? `Type "${t}" must be expense, income or transfer` : 'Type is missing');
    }

    let amount: Paise | null = null;
    const a = parseImportAmount(get(raw, 'amount'));
    const debit = parseImportAmount(get(raw, 'debit'));
    const credit = parseImportAmount(get(raw, 'credit'));
    let badAmount = false;
    if (a) {
      if (!a.ok) {
        errors.push(`Amount "${text(raw, 'amount')}": ${a.error}`);
        badAmount = true;
      } else amount = a.value;
    } else if (debit?.ok && debit.value !== 0) {
      amount = Math.abs(debit.value);
      kind ??= 'expense';
    } else if (credit?.ok && credit.value !== 0) {
      amount = Math.abs(credit.value);
      kind ??= 'income';
    }
    if (amount === null && !badAmount) errors.push('Amount is missing');
    else if (amount !== null && amount < 0) {
      if (columns.type !== undefined) errors.push('Amount must be positive; the type column says which way the money went');
      else errors.push('Negative amount: add a "type" column (expense or income) instead of a minus sign');
    } else if (amount === 0) errors.push('Amount is zero');

    const tags = (text(raw, 'tags') ?? '')
      .split(/[;|]/)
      .map((t) => t.trim())
      .filter(Boolean);
    rows.push({
      line,
      date,
      kind,
      amount: amount !== null && amount > 0 ? amount : null,
      payee: text(raw, 'payee'),
      note: text(raw, 'note'),
      sourceAccount: text(raw, 'account'),
      sourceToAccount: text(raw, 'toAccount'),
      sourceCategory: text(raw, 'category'),
      sourceSubcategory: text(raw, 'subcategory'),
      tags,
      errors,
    });
  }
  return { preset, headerLine: headerIdx + 1, headers: (grid[headerIdx] ?? []).map(cellText), columns, rows, fileTotal };
}

// ---------------------------------------------------------------------------
// Cross-checking the file's own TOTAL row
// ---------------------------------------------------------------------------

export type TotalCheck =
  | { kind: 'none' }
  | { kind: 'match'; total: Paise }
  /** `prefixRows`: the TOTAL equals the sum of only the first N rows (a formula that wasn't extended). */
  | { kind: 'mismatch'; fileTotal: Paise; rowsTotal: Paise; prefixRows: number | null };

/** The sheet's TOTAL sums every amount as written (money in and out alike), so that's what we compare. */
export function checkFileTotal(sheet: ParsedSheet): TotalCheck {
  if (!sheet.fileTotal) return { kind: 'none' };
  const amounts = sheet.rows.map((r) => r.amount ?? 0);
  const rowsTotal = amounts.reduce((s, a) => s + a, 0);
  if (rowsTotal === sheet.fileTotal.amount) return { kind: 'match', total: rowsTotal };
  let run = 0;
  let prefixRows: number | null = null;
  for (let i = 0; i < amounts.length; i++) {
    run += amounts[i];
    if (run === sheet.fileTotal.amount) {
      prefixRows = i + 1;
      break;
    }
  }
  return { kind: 'mismatch', fileTotal: sheet.fileTotal.amount, rowsTotal, prefixRows };
}

// ---------------------------------------------------------------------------
// Category rules for free-text categories (expense-sheet preset)
// ---------------------------------------------------------------------------

/** A category by name; the service resolves names to ids. `auto` = suggest from payee history. */
export type CategoryTarget = { kind: 'expense' | 'income'; parent: string; child?: string } | { kind: 'auto' };

const E = (parent: string, child?: string): CategoryTarget => ({ kind: 'expense', parent, child });

/** Ordered: the first match wins, so specific rules come before broad ones. */
const RULES: [RegExp, CategoryTarget][] = [
  [/^(CREDIT|CREDITED|RECEIVED|PAID BACK)$|REFUND|CASHBACK/, { kind: 'income', parent: 'Refunds & cashback' }],
  [/^(UNKNOWN|UNCATEGORI[SZ]ED|NA|N\/A|-)$/, { kind: 'auto' }],
  [/JAM ROOM|MOVIE|ENTERTAIN|GAME|CONCERT|EVENT/, E('Entertainment')],
  [/TAXI|CAB\b|UBER|OLA\b|RAPIDO/, E('Transport', 'Taxi')],
  [/\bAUTO\b/, E('Transport', 'Auto-rickshaw')],
  [/\bBUS\b/, E('Transport', 'Bus')],
  [/METRO/, E('Transport', 'Metro')],
  [/FUEL|PETROL|DIESEL/, E('Transport', 'Fuel')],
  [/PARKING/, E('Transport', 'Parking')],
  [/TRAVEL|TRIP|TRAIN|FLIGHT/, E('Travel')],
  [/BLINKIT|ZEPTO|INSTAMART|BIGBASKET|GROCER/, E('Groceries')],
  [/VEGETABLE|FRUIT/, E('Groceries', 'Vegetables & fruits')],
  [/SWIGGY|ZOMATO|DELIVERY/, E('Food & Dining', 'Food delivery')],
  [/COFFEE|CAFE/, E('Food & Dining', 'Cafes')],
  [/VENDING|BAKERY|SNACK|BUTTERMILK|LASSI|LIME SODA|SODA|JUICE|SANDWICH|\bTEA\b|CHAI|ICE CREAM/, E('Food & Dining', 'Snacks')],
  [/FOOD|DRINK|LUNCH|DINNER|BREAKFAST|MEAL|RESTAURANT|CANTEEN|MESS/, E('Food & Dining')],
  [/PRINT|XEROX/, E('Education', 'Printing')],
  [/STATIONERY|GLUE|\bPEN\b|NOTEBOOK/, E('Education', 'Stationery')],
  [/\bBOOKS?\b/, E('Education', 'Books')],
  [/REGISTRATION|COMPETITION|COLLEGE/, E('Education', 'Other education')],
  [/WASHING|LAUNDRY/, E('Health & Personal Care', 'Laundry')],
  [/MEDIC|PHARMA|DOCTOR|HOSPITAL/, E('Health & Personal Care', 'Medicines')],
  [/HEALTH/, E('Health & Personal Care')],
  [/RECHARGE/, E('Bills & Subscriptions', 'Mobile recharge')],
  [/WIFI|WI-FI|INTERNET|BROADBAND/, E('Bills & Subscriptions', 'Internet & Wi-Fi')],
  [/BILL|SUBSCRIPTION/, E('Bills & Subscriptions')],
  [/SHOPPING|CLOTH|SHOES|AMAZON|FLIPKART|MYNTRA/, E('Shopping')],
  [/GIFT/, E('Gifts')],
  [/FEE|CHARGE/, E('Fees & Charges')],
  [/MISC/, E('Miscellaneous')],
];

/** Default category for a free-text source category, plus tags implied by it ("TAXI SPLIT" → split). */
export function ruleForSourceCategory(source: string | null): { target: CategoryTarget; tags: string[] } {
  const s = (source ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
  const tags = /\b(SPLIT|SHARE|SHARED)\b/.test(s) ? ['split'] : [];
  if (!s) return { target: { kind: 'auto' }, tags };
  for (const [re, target] of RULES) if (re.test(s)) return { target, tags };
  return { target: { kind: 'auto' }, tags };
}

/** Grouping key for a source category ("Taxi split" and "TAXI SPLIT" are the same). */
export function sourceKey(source: string | null): string {
  return (source ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Duplicates
// ---------------------------------------------------------------------------

export function duplicateKey(date: ISODate, kind: RowKind, amount: Paise, payee: string | null): string {
  return `${date}|${kind}|${amount}|${normalizePayee(payee)}`;
}

/**
 * Flags rows that already exist. Matching is by count: if the file has three ₹10 bakery rows on a
 * day and the app already has two, only one of the three is new.
 */
export function markDuplicates(keys: readonly string[], existing: ReadonlyMap<string, number>): boolean[] {
  const left = new Map(existing);
  return keys.map((k) => {
    const n = left.get(k) ?? 0;
    if (n > 0) {
      left.set(k, n - 1);
      return true;
    }
    return false;
  });
}
