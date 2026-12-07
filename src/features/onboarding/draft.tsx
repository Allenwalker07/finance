/** Onboarding draft shared by the three setup screens; saved atomically at the end. */
import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';

import { parseAmount } from '../../domain/money';
import { localToday, periodFor } from '../../domain/period';
import { initialAccounts, type DraftAccount } from './accountsDraft';

export type { DraftAccount } from './accountsDraft';

export type OnboardingDraft = {
  displayName: string;
  accounts: DraftAccount[];
  budgetText: string;
};

const initial: OnboardingDraft = {
  displayName: '',
  accounts: initialAccounts(),
  budgetText: '',
};

const DraftContext = createContext<[OnboardingDraft, Dispatch<SetStateAction<OnboardingDraft>>] | null>(null);

export function useOnboardingDraft() {
  const v = useContext(DraftContext);
  if (!v) throw new Error('useOnboardingDraft outside onboarding');
  return v;
}

export function OnboardingDraftProvider({ children }: { children: ReactNode }) {
  const state = useState<OnboardingDraft>(initial);
  return <DraftContext.Provider value={state}>{children}</DraftContext.Provider>;
}

export function asOfDate(a: DraftAccount, today = localToday()) {
  return a.asOf === 'today' ? today : periodFor(today, 1).start;
}

export function accountErrors(a: DraftAccount, all: DraftAccount[]): { name?: string; balance?: string } {
  const e: { name?: string; balance?: string } = {};
  if (!a.name.trim()) e.name = 'Give this account a name';
  else if (all.some((o) => o.key !== a.key && o.name.trim().toLowerCase() === a.name.trim().toLowerCase())) e.name = 'Another account has this name';
  const p = parseAmount(a.balanceText.trim() === '' ? '0' : a.balanceText);
  if (!p.ok) e.balance = p.error;
  return e;
}
