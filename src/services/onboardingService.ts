import { isValidDate } from '../domain/period';
import type { Db } from '../db/types';
import { createAccount, type AccountType } from './accountService';
import { setDefaultTotalBudget } from './budgetService';
import { ValidationError, type Ctx } from './context';
import { getSetting, setSetting } from './setupService';

export interface OnboardingAccount {
  name: string;
  type: AccountType;
  openingBalance: number;
  openingDate: string;
}

export interface OnboardingInput {
  displayName: string;
  accounts: OnboardingAccount[];
  /** Monthly expense budget in paise; null to skip for now. */
  monthlyBudget: number | null;
}

export function isOnboarded(db: Db): boolean {
  return getSetting<string | null>(db, 'onboarded_at', null) !== null;
}

export function validateOnboarding(input: OnboardingInput): string[] {
  const errors: string[] = [];
  if (input.accounts.length === 0) errors.push('Add at least one account');
  const names = new Set<string>();
  input.accounts.forEach((a, i) => {
    const label = a.name.trim() || `Account ${i + 1}`;
    if (!a.name.trim()) errors.push(`Give account ${i + 1} a name`);
    else if (names.has(a.name.trim().toLowerCase())) errors.push(`Two accounts are called "${a.name.trim()}"`);
    names.add(a.name.trim().toLowerCase());
    if (!Number.isSafeInteger(a.openingBalance)) errors.push(`${label}: opening balance is invalid`);
    if (!isValidDate(a.openingDate)) errors.push(`${label}: date is invalid`);
  });
  if (input.monthlyBudget != null && (!Number.isSafeInteger(input.monthlyBudget) || input.monthlyBudget < 0))
    errors.push('Budget must be zero or more');
  return errors;
}

/** All-or-nothing: either every account, the budget and the profile are saved, or nothing is. */
export function completeOnboarding(ctx: Ctx, input: OnboardingInput): void {
  const errors = validateOnboarding(input);
  if (errors.length) throw new ValidationError(errors);
  ctx.db.transaction((db) => {
    if (isOnboarded(db)) throw new ValidationError(['Setup has already been completed']);
    const c = { ...ctx, db };
    for (const a of input.accounts) createAccount(c, { ...a, name: a.name.trim() });
    setSetting(db, 'display_name', input.displayName.trim());
    if (input.monthlyBudget != null) setDefaultTotalBudget(c, input.monthlyBudget);
    setSetting(db, 'onboarded_at', ctx.now());
  });
}
