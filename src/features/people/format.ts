/** Wording for money between people. */
import { formatINR } from '../../domain/money';

/** "owes you ₹200", "you owe ₹300", "all settled". */
export function balanceText(balance: number): string {
  return balance > 0 ? `owes you ${formatINR(balance)}` : balance < 0 ? `you owe ${formatINR(-balance)}` : 'all settled';
}
