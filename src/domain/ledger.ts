/**
 * The accounting rules. Every balance, total, report and export is derived through these
 * functions; see docs/ACCOUNTING_RULES.md. Callers pass only live (non-deleted) rows.
 */
import { assertPaise, type Paise } from './money';
import { addDays, isValidDate, type ISODate } from './period';

export const TX_TYPES = [
  'expense',
  'income',
  'transfer',
  'adjustment',
  'lend',
  'borrow',
  'repay_in',
  'repay_out',
  'write_off',
] as const;
export type TxType = (typeof TX_TYPES)[number];

export const INCOME_CLASSES = ['allowance', 'family', 'earned', 'gift', 'refund', 'other'] as const;
export type IncomeClass = (typeof INCOME_CLASSES)[number];

export const DEBT_TYPES: readonly TxType[] = ['lend', 'borrow', 'repay_in', 'repay_out', 'write_off'];

/** One person's part of a split expense. */
export interface SplitLine {
  personId: string;
  amount: Paise;
  /** owed_to_me: I paid and they owe me their part. i_owe: they paid and I owe them my share. */
  direction: 'owed_to_me' | 'i_owe';
}

export interface LedgerTx {
  id: string;
  type: TxType;
  date: ISODate;
  /** Cash moved, in paise. Positive, except adjustments, which are signed and non-zero. */
  amount: Paise;
  /** Expense only: my own consumption when it differs from the cash paid (splits / someone paid for me). */
  shareAmount: Paise | null;
  accountId: string | null;
  toAccountId: string | null;
  personId?: string | null;
  /** Resolved from the category for income rows; null otherwise. */
  incomeClass: IncomeClass | null;
  adjustmentReason?: string | null;
  /** Expense only: who shares it. Their parts are what others owe me, or what I owe the person who paid. */
  splits?: readonly SplitLine[];
}

export interface LedgerAccount {
  id: string;
  openingBalance: Paise;
  /** The opening balance is the balance at the start of this date. */
  openingDate: ISODate;
  includeInTotal: boolean;
  /** The bank's required minimum balance: kept out of the money Home and safe to spend count as yours. */
  minBalance?: Paise;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export function validateTx(tx: LedgerTx, accounts: ReadonlyMap<string, LedgerAccount>): string[] {
  const errors: string[] = [];
  if (!TX_TYPES.includes(tx.type)) errors.push(`Unknown transaction type "${tx.type}"`);
  if (!isValidDate(tx.date)) errors.push('Date is invalid');
  if (!Number.isSafeInteger(tx.amount)) errors.push('Amount must be a whole number of paise');
  else if (tx.type === 'adjustment' ? tx.amount === 0 : tx.amount <= 0)
    errors.push(tx.type === 'adjustment' ? 'Adjustment cannot be zero' : 'Amount must be greater than zero');

  const needsAccount = tx.type !== 'expense' && tx.type !== 'write_off';
  if (needsAccount && !tx.accountId) errors.push('Choose an account');
  if (tx.type === 'write_off' && tx.accountId) errors.push('A write-off does not move money between accounts');

  if (tx.type === 'transfer') {
    if (!tx.toAccountId) errors.push('Choose the account to transfer to');
    else if (tx.toAccountId === tx.accountId) errors.push('Choose two different accounts for a transfer');
  } else if (tx.toAccountId) {
    errors.push('Only transfers have a destination account');
  }

  if (tx.shareAmount != null) {
    if (tx.type !== 'expense') errors.push('Only expenses can have a personal share');
    else if (!Number.isSafeInteger(tx.shareAmount) || tx.shareAmount < 0) errors.push('Your share must be zero or more');
    else if (tx.accountId && tx.shareAmount > tx.amount) errors.push('Your share cannot exceed the amount you paid');
  }
  if (tx.type === 'expense' && !tx.accountId && tx.shareAmount == null)
    errors.push('Choose an account, or record that someone else paid');

  if (DEBT_TYPES.includes(tx.type) && !tx.personId) errors.push('Choose a person');
  if (tx.splits?.length) errors.push(...validateSplits(tx));
  if (tx.type === 'adjustment' && !tx.adjustmentReason?.trim()) errors.push('An adjustment needs a reason');
  if (tx.type === 'income' && !tx.incomeClass) errors.push('Income needs a category');

  for (const id of [tx.accountId, tx.toAccountId]) {
    if (!id) continue;
    const acc = accounts.get(id);
    if (!acc) errors.push('Account not found');
    else if (isValidDate(tx.date) && tx.date < acc.openingDate)
      errors.push(`This date is before the account's opening balance date (${acc.openingDate})`);
  }
  return errors;
}

/**
 * A split must add up exactly (spec §7):
 * - I paid (account set): every line is owed to me, and my share + their parts = what I paid.
 * - Someone else paid (no account): one line, what I owe them, equal to my share.
 */
export function validateSplits(tx: LedgerTx): string[] {
  const lines = tx.splits ?? [];
  const errors: string[] = [];
  if (tx.type !== 'expense') return ['Only expenses can be split'];
  if (lines.some((l) => !Number.isSafeInteger(l.amount) || l.amount <= 0)) errors.push('Each person’s part must be more than zero');
  if (new Set(lines.map((l) => l.personId)).size !== lines.length) errors.push('Each person can appear only once in a split');
  if (tx.shareAmount == null) return [...errors, 'A split needs your own share'];
  if (tx.accountId) {
    if (lines.some((l) => l.direction !== 'owed_to_me')) errors.push('When you paid, everyone else owes you');
    const total = tx.shareAmount + lines.reduce((s, l) => s + l.amount, 0);
    if (total !== tx.amount) errors.push(`Your share and everyone’s parts add up to ${total / 100}, not the ${tx.amount / 100} paid`);
  } else {
    if (lines.length !== 1 || lines[0].direction !== 'i_owe') errors.push('When someone else paid, choose who to pay back');
    else if (lines[0].amount !== tx.shareAmount) errors.push('What you owe must equal your share');
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Per-transaction effects
// ---------------------------------------------------------------------------

export type AccountEffect = { accountId: string; delta: Paise };

/** How a transaction moves money in each account. */
export function accountEffects(tx: LedgerTx): AccountEffect[] {
  const a = tx.accountId;
  switch (tx.type) {
    case 'expense':
      return a ? [{ accountId: a, delta: -tx.amount }] : [];
    case 'income':
    case 'borrow':
    case 'repay_in':
    case 'adjustment': // signed
      return [{ accountId: a!, delta: tx.amount }];
    case 'lend':
    case 'repay_out':
      return [{ accountId: a!, delta: -tx.amount }];
    case 'transfer':
      return [
        { accountId: a!, delta: -tx.amount },
        { accountId: tx.toAccountId!, delta: tx.amount },
      ];
    case 'write_off':
      return [];
  }
}

/** Contribution to Total Income. Refunds, repayments, borrowing and transfers are never income. */
export function incomeOf(tx: LedgerTx): Paise {
  return tx.type === 'income' && tx.incomeClass !== 'refund' ? tx.amount : 0;
}

/** Contribution to Total Expenses (my consumption). Refunds reduce it; write-offs add to it. */
export function expenseOf(tx: LedgerTx): Paise {
  switch (tx.type) {
    case 'expense':
      return tx.shareAmount ?? tx.amount;
    case 'income':
      return tx.incomeClass === 'refund' ? -tx.amount : 0;
    case 'write_off':
      return tx.amount;
    default:
      return 0;
  }
}

/**
 * Per person: how a transaction changes what they owe me (+) or I owe them (−). Includes split
 * lines. This is the single rule for every debt figure (People, close wizard, Excel).
 */
export function debtEffects(tx: LedgerTx): { personId: string; delta: Paise }[] {
  const out: { personId: string; delta: Paise }[] = [];
  if (tx.personId) {
    const e = debtEffect(tx);
    if (e.receivable - e.payable !== 0) out.push({ personId: tx.personId, delta: e.receivable - e.payable });
  }
  if (tx.type === 'expense') for (const l of tx.splits ?? []) out.push({ personId: l.personId, delta: l.direction === 'owed_to_me' ? l.amount : -l.amount });
  return out;
}

/** Change to what others owe me (+) / what I owe others (−), per transaction, excluding split lines. */
export function debtEffect(tx: LedgerTx): { receivable: Paise; payable: Paise } {
  switch (tx.type) {
    case 'lend':
      return { receivable: tx.amount, payable: 0 };
    case 'repay_in':
      return { receivable: -tx.amount, payable: 0 };
    case 'write_off':
      return { receivable: -tx.amount, payable: 0 };
    case 'borrow':
      return { receivable: 0, payable: tx.amount };
    case 'repay_out':
      return { receivable: 0, payable: -tx.amount };
    default:
      return { receivable: 0, payable: 0 };
  }
}

// ---------------------------------------------------------------------------
// Balances
// ---------------------------------------------------------------------------

/**
 * Balance of an account at the end of `asOf` (inclusive). Before the account's opening date
 * the account did not exist in the app, so its balance is 0.
 */
export function balanceAsOf(account: LedgerAccount, txs: readonly LedgerTx[], asOf?: ISODate): Paise {
  if (asOf !== undefined && asOf < account.openingDate) return 0;
  let bal = account.openingBalance;
  for (const tx of txs) {
    if (asOf !== undefined && tx.date > asOf) continue;
    for (const e of accountEffects(tx)) if (e.accountId === account.id) bal += e.delta;
  }
  assertPaise(bal, 'balance');
  return bal;
}

export function balances(accounts: readonly LedgerAccount[], txs: readonly LedgerTx[], asOf?: ISODate) {
  const exists = (a: LedgerAccount) => asOf === undefined || asOf >= a.openingDate;
  const byAccount = new Map<string, Paise>();
  for (const a of accounts) byAccount.set(a.id, exists(a) ? a.openingBalance : 0);
  const live = new Set(accounts.filter(exists).map((a) => a.id));
  for (const tx of txs) {
    if (asOf !== undefined && tx.date > asOf) continue;
    for (const e of accountEffects(tx)) {
      if (live.has(e.accountId)) byAccount.set(e.accountId, byAccount.get(e.accountId)! + e.delta);
    }
  }
  let combined = 0;
  let minimums = 0;
  for (const a of accounts) {
    if (!a.includeInTotal) continue;
    combined += byAccount.get(a.id)!;
    minimums += a.minBalance ?? 0;
  }
  // `combined` is the money actually there (reports, backups); `available` leaves out minimum balances.
  return { byAccount, combined, minimums, available: combined - minimums };
}

/** Accounts in the total whose balance is under their minimum, with how far under. */
export function belowMinimum(accounts: readonly LedgerAccount[], byAccount: ReadonlyMap<string, Paise>): { accountId: string; minBalance: Paise; short: Paise }[] {
  const out: { accountId: string; minBalance: Paise; short: Paise }[] = [];
  for (const a of accounts) {
    const min = a.minBalance ?? 0;
    const bal = byAccount.get(a.id) ?? 0;
    if (a.includeInTotal && min > 0 && bal < min) out.push({ accountId: a.id, minBalance: min, short: min - bal });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Period summary
// ---------------------------------------------------------------------------

export type OtherBucket =
  | 'openingBalances'
  | 'adjustments'
  | 'lent'
  | 'borrowed'
  | 'repaymentsIn'
  | 'repaymentsOut'
  | 'writeOffs'
  | 'splitsAndShared'
  | 'excludedAccounts';

export interface AccountPeriodSummary {
  accountId: string;
  opening: Paise;
  income: Paise;
  /** Cash paid out by expenses from this account (not the personal share). */
  expenses: Paise;
  transfersIn: Paise;
  transfersOut: Paise;
  /** Everything else: adjustments, lending, repayments, refunds, opening balance set in this period. */
  other: Paise;
  closing: Paise;
}

export interface PeriodSummary {
  start: ISODate;
  end: ISODate;
  openingCombined: Paise;
  closingCombined: Paise;
  income: Paise;
  expenses: Paise;
  netCashFlow: Paise;
  /** (closing − opening) − net cash flow, explained by `otherBreakdown`. 0 when only ordinary rows exist. */
  otherMovements: Paise;
  otherBreakdown: Partial<Record<OtherBucket, Paise>>;
  accounts: AccountPeriodSummary[];
  transactionCount: number;
}

/**
 * Which "other movements" line a transaction's unexplained cash belongs to. Anything touching an
 * account outside the combined total (e.g. imported history) is filed under that account first.
 */
export function bucketFor(tx: LedgerTx, included: ReadonlySet<string>): OtherBucket {
  const outside = (id: string | null) => id != null && !included.has(id);
  if (outside(tx.accountId) || outside(tx.toAccountId)) return 'excludedAccounts';
  switch (tx.type) {
    case 'adjustment':
      return 'adjustments';
    case 'lend':
      return 'lent';
    case 'borrow':
      return 'borrowed';
    case 'repay_in':
      return 'repaymentsIn';
    case 'repay_out':
      return 'repaymentsOut';
    case 'write_off':
      return 'writeOffs';
    case 'expense':
      return 'splitsAndShared';
    default:
      return 'excludedAccounts';
  }
}

export function summarize(
  accounts: readonly LedgerAccount[],
  allTxs: readonly LedgerTx[],
  start: ISODate,
  end: ISODate,
): PeriodSummary {
  const dayBefore = addDays(start, -1);
  const opening = balances(accounts, allTxs, dayBefore);
  const closing = balances(accounts, allTxs, end);
  const inPeriod = allTxs.filter((t) => t.date >= start && t.date <= end);
  const included = new Set(accounts.filter((a) => a.includeInTotal).map((a) => a.id));

  let income = 0;
  let expenses = 0;
  const breakdown: Partial<Record<OtherBucket, Paise>> = {};
  const addBucket = (b: OtherBucket, v: Paise) => {
    if (v !== 0) breakdown[b] = (breakdown[b] ?? 0) + v;
  };

  const perAcc = new Map<string, AccountPeriodSummary>();
  for (const a of accounts) {
    perAcc.set(a.id, {
      accountId: a.id,
      opening: opening.byAccount.get(a.id)!,
      income: 0,
      expenses: 0,
      transfersIn: 0,
      transfersOut: 0,
      other: 0,
      closing: closing.byAccount.get(a.id)!,
    });
    // Opening balance that comes into existence during this period.
    if (a.openingDate >= start && a.openingDate <= end && a.includeInTotal) addBucket('openingBalances', a.openingBalance);
  }

  for (const tx of inPeriod) {
    const inc = incomeOf(tx);
    const exp = expenseOf(tx);
    income += inc;
    expenses += exp;

    let combinedCash = 0;
    for (const e of accountEffects(tx)) if (included.has(e.accountId)) combinedCash += e.delta;
    const unexplained = combinedCash - (inc - exp);
    if (unexplained !== 0) addBucket(bucketFor(tx, included), unexplained);

    const s = (id: string | null) => (id ? perAcc.get(id) : undefined);
    if (tx.type === 'income' && tx.incomeClass !== 'refund') s(tx.accountId) && (s(tx.accountId)!.income += tx.amount);
    else if (tx.type === 'expense') s(tx.accountId) && (s(tx.accountId)!.expenses += tx.amount);
    else if (tx.type === 'transfer') {
      s(tx.accountId) && (s(tx.accountId)!.transfersOut += tx.amount);
      s(tx.toAccountId) && (s(tx.toAccountId)!.transfersIn += tx.amount);
    }
  }

  for (const a of perAcc.values()) {
    a.other = a.closing - a.opening - a.income + a.expenses - a.transfersIn + a.transfersOut;
  }

  const netCashFlow = income - expenses;
  const otherMovements = closing.combined - opening.combined - netCashFlow;
  const explained = Object.values(breakdown).reduce((s, v) => s + (v ?? 0), 0);
  if (explained !== otherMovements) {
    // Should be impossible; surfaces as a failed integrity check rather than a silent wrong report.
    throw new Error(`Ledger integrity error: other movements ${otherMovements} ≠ explained ${explained}`);
  }

  return {
    start,
    end,
    openingCombined: opening.combined,
    closingCombined: closing.combined,
    income,
    expenses,
    netCashFlow,
    otherMovements,
    otherBreakdown: breakdown,
    accounts: [...perAcc.values()],
    transactionCount: inPeriod.length,
  };
}
