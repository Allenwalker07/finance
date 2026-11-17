/** Budget Editor: the total, by type and per category, for every month or this month only. */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, Card, HeaderButton, Screen, SectionHeader, Segmented, TextField } from '../design/components';
import { SPACE } from '../design/tokens';
import { formatINR, parseAmount } from '../domain/money';
import { localToday, periodFor } from '../domain/period';
import { ValidationError } from '../services/context';
import { copyBudgetsFromPrevious, saveBudgets, type ApplyTo, type BudgetDraft } from '../services/budgetService';
import { startDay } from '../services/ledgerQueries';
import { getBudgetEditor, type EditorLine } from '../services/planQueries';
import { getCtx, useLiveQuery } from '../state/appDb';
import { showToast } from '../state/toast';

const toText = (paise: number | null) => (paise == null ? '' : String(paise / 100));
const monthLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

export default function BudgetEdit() {
  const params = useLocalSearchParams<{ key?: string }>();
  const today = localToday();
  const e = useLiveQuery((db) => getBudgetEditor(db, params.key ?? periodFor(today, startDay(db)).key), [params.key ?? '', today]);
  const lines = [e.total, ...e.byType, ...e.categories];
  const [apply, setApply] = useState<ApplyTo>('every');
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.key, toText(l.amount)])));
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const month = monthLabel(e.period.start);

  const parsed = (l: EditorLine): { ok: true; value: number | null } | { ok: false; error: string } => {
    const t = (text[l.key] ?? '').trim();
    if (!t) return { ok: true, value: null };
    const p = parseAmount(t);
    if (!p.ok) return p;
    return p.value < 0 ? { ok: false, error: 'A budget must be zero or more' } : p;
  };
  const value = (l: EditorLine) => {
    const p = parsed(l);
    return p.ok ? p.value : null;
  };
  const categorySum = e.categories.reduce((s, l) => s + (value(l) ?? 0), 0);
  const total = value(e.total);

  const save = () => {
    const errs: Record<string, string> = {};
    const drafts: BudgetDraft[] = [];
    for (const l of lines) {
      const p = parsed(l);
      if (!p.ok) {
        errs[l.key] = p.error;
        continue;
      }
      // Only lines you edited. "Every month" also drops this month's one-off change to an edited line.
      const changed = touched.has(l.key) && (apply === 'every' ? p.value !== l.every || l.amount !== l.every : p.value !== l.amount);
      if (changed) drafts.push({ scope: l.scope, targetId: l.targetId, amount: p.value });
    }
    setErrors(errs);
    if (Object.keys(errs).length) {
      setFormError('Fix the amounts marked below.');
      return;
    }
    try {
      if (drafts.length) saveBudgets(getCtx(), e.period.key, apply, drafts);
      showToast(drafts.length ? `Budgets saved for ${apply === 'every' ? 'every month' : month}` : 'No changes');
      router.back();
    } catch (err) {
      setFormError(err instanceof ValidationError ? err.errors.join('\n') : String(err));
    }
  };

  const field = (l: EditorLine, label = l.name) => {
    const hint =
      l.lastMonth != null
        ? `Last month: ${formatINR(l.lastMonth)}${l.every != null && l.every !== l.lastMonth ? ` · every month: ${formatINR(l.every)}` : ''}`
        : l.every != null && l.every !== l.amount
          ? `Every month: ${formatINR(l.every)}`
          : undefined;
    return (
      <TextField
        key={l.key}
        label={label}
        prefix="₹"
        placeholder="No budget"
        keyboardType="numbers-and-punctuation"
        value={text[l.key] ?? ''}
        onChangeText={(t) => {
          setText((x) => ({ ...x, [l.key]: t }));
          setTouched((x) => new Set(x).add(l.key));
          setErrors((x) => ({ ...x, [l.key]: '' }));
          setFormError(null);
        }}
        error={errors[l.key] || null}
        hint={hint}
        testID={l.scope === 'category' ? `budget-cat-${l.name}` : `budget-${l.scope}`}
      />
    );
  };

  return (
    <Screen
      modal
      title="Budgets"
      subtitle={month}
      headerRight={<HeaderButton title="Cancel" onPress={() => router.back()} />}
      footer={<Button title="Save budgets" onPress={save} />}
    >
      <Segmented
        options={[
          { value: 'every', label: 'Every month' },
          { value: 'month', label: 'This month only' },
        ]}
        value={apply}
        onChange={(v) => {
          setApply(v);
          setFormError(null);
        }}
      />
      <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.sm }}>
        {apply === 'every'
          ? `Applies from ${month} on.`
          : `Only ${month} changes.`}
      </AppText>
      {formError && (
        <AppText variant="callout" tone="expense" style={{ marginTop: SPACE.md }} testID="budget-error">
          {`⚠ ${formError}`}
        </AppText>
      )}

      <SectionHeader title="Total" />
      <Card>{field(e.total, 'Monthly spending budget')}</Card>

      <SectionHeader title="By type (optional)" />
      <Card style={{ gap: SPACE.lg }}>
        {e.byType.map((l) => field(l, l.scope === 'essential' ? 'Essentials (groceries, transport, bills…)' : 'Non-essentials (eating out, shopping, fun…)'))}
      </Card>

      <SectionHeader title="Categories (optional)" />
      <Card style={{ gap: SPACE.lg }}>{e.categories.map((l) => field(l))}</Card>
      {total != null && categorySum > total && (
        <AppText variant="caption" tone="warning" style={{ marginTop: SPACE.sm }}>
          {`⚠ Category budgets add up to ${formatINR(categorySum)}, more than the ${formatINR(total)} total. You can still save.`}
        </AppText>
      )}

      {e.copyChanges > 0 && (
        <View style={{ marginTop: SPACE.xl }}>
          <Button
            title="Copy last month’s budgets"
            variant="secondary"
            icon="arrow.uturn.backward"
            onPress={() => {
              copyBudgetsFromPrevious(getCtx(), e.period.key);
              showToast(`Copied ${monthLabel(e.previous.start)} budgets to ${month}`);
              router.back();
            }}
          />
          <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.xs }}>
            {`Makes ${month} match ${monthLabel(e.previous.start)}, for this month only.`}
          </AppText>
        </View>
      )}
    </Screen>
  );
}
