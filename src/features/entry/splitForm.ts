/** The split sheet's form, turned into a split plan (no React, so it's unit-tested). */
import { parseAmount, type Paise } from '../../domain/money';
import { customSplit, equalSplit, unassigned, type SplitPlan } from '../../domain/split';

export interface SplitState {
  /** Everyone sharing the bill besides me. */
  people: string[];
  /** 'me', or the id of the person who paid. */
  payer: string;
  mode: 'equal' | 'custom';
  /** Custom mode: each person's part and my share, as typed. */
  parts: Record<string, string>;
  myShare: string;
}

export const emptySplit = (): SplitState => ({ people: [], payer: 'me', mode: 'equal', parts: {}, myShare: '' });

const paise = (text: string | undefined): Paise | null => {
  if (!text?.trim()) return 0;
  const p = parseAmount(text.trim());
  return p.ok ? p.value : null;
};

export type SplitResult = { ok: true; plan: SplitPlan } | { ok: false; error: string };

export function planFor(total: Paise | null, s: SplitState): SplitResult {
  if (total == null || total <= 0) return { ok: false, error: 'Enter the amount first' };
  if (s.people.length === 0) return { ok: false, error: 'Choose who shared it' };
  const payer = s.payer === 'me' ? ({ kind: 'me' } as const) : ({ kind: 'person', personId: s.payer } as const);
  if (s.mode === 'equal') return { ok: true, plan: equalSplit(total, s.people, payer) };

  const mine = paise(s.myShare);
  if (mine == null) return { ok: false, error: 'Your share isn’t a valid amount' };
  if (payer.kind === 'person') {
    if (mine <= 0 || mine > total) return { ok: false, error: 'Enter your share of the bill' };
    return { ok: true, plan: customSplit(total, mine, [], payer) };
  }
  const parts = s.people.map((personId) => ({ personId, amount: paise(s.parts[personId]) }));
  if (parts.some((p) => p.amount == null)) return { ok: false, error: 'One of the parts isn’t a valid amount' };
  const valid = parts as { personId: string; amount: Paise }[];
  const left = unassigned(total, mine, valid);
  if (left !== 0) return { ok: false, error: left > 0 ? `₹${left / 100} still to assign` : `Parts add up to ₹${-left / 100} more than the bill` };
  if (valid.every((p) => p.amount === 0)) return { ok: false, error: 'Give someone a part, or remove the split' };
  return { ok: true, plan: customSplit(total, mine, valid, payer) };
}
