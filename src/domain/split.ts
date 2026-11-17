/**
 * Splitting a bill at entry (spec §7). Pure: turns "₹600, me + Rahul + Meera, equally, I paid" into
 * my share and each person's part, exactly to the paisa (the extra paise go to me first).
 */
import { splitEvenly, type Paise } from './money';
import type { SplitLine } from './ledger';

export type Payer = { kind: 'me' } | { kind: 'person'; personId: string };

export interface SplitPlan {
  /** What the expense row stores: cash paid (0 cash moves when someone else paid). */
  amount: Paise;
  shareAmount: Paise;
  /** Whether the row has an account: only when I paid. */
  iPaid: boolean;
  lines: SplitLine[];
}

/** Equal parts for me and `people`; with someone else paying, only my share is owed (to them). */
export function equalSplit(total: Paise, people: readonly string[], payer: Payer = { kind: 'me' }): SplitPlan {
  const parts = splitEvenly(total, people.length + 1);
  return customSplit(total, parts[0], people.map((personId, i) => ({ personId, amount: parts[i + 1] })), payer);
}

/**
 * Custom parts. When I paid, each person owes me their part. When someone else paid, I owe the payer
 * my share and the others' parts are between them, so they aren't recorded.
 */
export function customSplit(total: Paise, myShare: Paise, parts: readonly { personId: string; amount: Paise }[], payer: Payer = { kind: 'me' }): SplitPlan {
  if (payer.kind === 'me') {
    return { amount: total, shareAmount: myShare, iPaid: true, lines: parts.filter((p) => p.amount > 0).map((p) => ({ ...p, direction: 'owed_to_me' })) };
  }
  return { amount: total, shareAmount: myShare, iPaid: false, lines: [{ personId: payer.personId, amount: myShare, direction: 'i_owe' }] };
}

/** How much of the bill is still unassigned in a custom split (0 when it adds up). */
export function unassigned(total: Paise, myShare: Paise, parts: readonly { amount: Paise }[]): Paise {
  return total - myShare - parts.reduce((s, p) => s + p.amount, 0);
}

/** "Hi Rahul, your share of Taxi on 12 Oct was ₹200. You can UPI me when convenient. Thanks!" */
export function reminderText(name: string, owed: Paise, what: string | null, formatted: (p: Paise) => string): string {
  const first = name.trim().split(/\s+/)[0] || name;
  return what
    ? `Hi ${first}, a reminder about ${formatted(owed)} for ${what}. You can UPI me whenever it suits you. Thanks!`
    : `Hi ${first}, a reminder about the ${formatted(owed)} between us. You can UPI me whenever it suits you. Thanks!`;
}
