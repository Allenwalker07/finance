/** Pure helpers for the accounts step of setup (see draft.tsx). */
import type { AccountType } from '../../services/accountService';

export type DraftAccount = {
  key: string;
  name: string;
  type: AccountType;
  /** Raw text as typed, parsed on submit */
  balanceText: string;
  asOf: 'today' | 'monthStart';
};

/** Setup starts with one bank account and Cash: most people have at least those, and an unnamed extra card blocks Continue. */
export function initialAccounts(): DraftAccount[] {
  return [
    { key: 'a1', name: '', type: 'bank', balanceText: '', asOf: 'today' },
    { key: 'cash', name: 'Cash', type: 'cash', balanceText: '', asOf: 'today' },
  ];
}

/** A new, empty bank account, placed before Cash so Cash stays last. */
export function withNewAccount(accounts: DraftAccount[], key: string): DraftAccount[] {
  const fresh: DraftAccount = { key, name: '', type: 'bank', balanceText: '', asOf: 'today' };
  const cash = accounts.findIndex((a) => a.key === 'cash');
  return cash < 0 ? [...accounts, fresh] : [...accounts.slice(0, cash), fresh, ...accounts.slice(cash)];
}
