/** Add or edit a recurring payment: what, how often, and whether it records itself or reminds you. */
import DateTimePicker from '@react-native-community/datetimepicker';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Switch, View } from 'react-native';

import { AppText, Button, Card, Chip, HeaderButton, Screen, SectionHeader, Segmented, TextField } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { SPACE } from '../design/tokens';
import { evaluateAmount } from '../domain/money';
import { daysInMonth, localToday, makeDate, parseDate } from '../domain/period';
import { describe, occurrences, type Freq } from '../domain/recurrence';
import { CategoryPicker } from '../features/entry/CategoryPicker';
import { exprFromPaise } from '../features/entry/keypadLogic';
import { listAccounts } from '../services/accountService';
import { categoryPath } from '../services/categoryService';
import { ValidationError } from '../services/context';
import { createRule, endRule, getRule, setRulePaused, updateRule, type RuleInput, type RuleTemplate } from '../services/recurringService';
import { getTx } from '../services/transactionService';
import { getCtx, useLiveQuery } from '../state/appDb';
import { showToast } from '../state/toast';

type Kind = RuleTemplate['type'];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface Form {
  type: Kind;
  amount: string;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  name: string;
  freq: Freq;
  interval: string;
  weekday: number;
  startDate: string;
  endDate: string | null;
  mode: 'remind' | 'auto_post';
  isSubscription: boolean;
}

export default function RecurringEdit() {
  const params = useLocalSearchParams<{ id?: string; fromTx?: string }>();
  const { colors } = useTheme();
  const today = localToday();
  const accounts = useLiveQuery((db) => listAccounts(db));
  const existing = useLiveQuery((db) => (params.id ? getRule(db, params.id) : null), [params.id ?? '']);
  const [form, setForm] = useState<Form>(() => {
    const db = getCtx().db;
    if (params.id) {
      const r = getRule(db, params.id);
      return {
        type: r.template.type,
        amount: exprFromPaise(r.template.amount),
        accountId: r.template.accountId,
        toAccountId: r.template.toAccountId ?? null,
        categoryId: r.template.categoryId ?? null,
        name: r.template.payee || r.template.description || '',
        freq: r.recurrence.freq,
        interval: String(r.recurrence.interval),
        weekday: r.recurrence.byDay ?? 1,
        startDate: r.recurrence.startDate,
        endDate: r.recurrence.endDate,
        mode: r.mode,
        isSubscription: r.isSubscription,
      };
    }
    const tx = params.fromTx ? getTx(db, params.fromTx) : null;
    const type: Kind = tx && (tx.type === 'income' || tx.type === 'transfer') ? tx.type : 'expense';
    return {
      type,
      amount: tx ? exprFromPaise(tx.amount) : '',
      accountId: tx?.account_id ?? listAccounts(db)[0]?.id ?? '',
      toAccountId: tx?.to_account_id ?? null,
      categoryId: tx?.category_id ?? null,
      name: tx?.payee || tx?.description || '',
      freq: 'monthly',
      interval: '1',
      weekday: 1,
      // Repeating an existing payment: the next one is a month after it.
      startDate: tx ? nextMonth(tx.date) : today,
      endDate: null,
      mode: 'remind',
      isSubscription: false,
    };
  });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<Form>) => {
    setError(null);
    setForm((f) => ({ ...f, ...p }));
  };
  const category = useLiveQuery((db) => (form.categoryId ? categoryPath(db, form.categoryId) : null), [form.categoryId ?? '']);
  const amount = form.amount.trim() ? evaluateAmount(form.amount.trim()) : null;
  const interval = Number(form.interval);

  const input = (): RuleInput | null => {
    if (!amount?.ok) return null;
    return {
      template: {
        type: form.type,
        amount: amount.value,
        accountId: form.accountId,
        toAccountId: form.type === 'transfer' ? form.toAccountId : null,
        categoryId: form.type === 'transfer' ? null : form.categoryId,
        payee: form.name.trim() || null,
      },
      recurrence: {
        freq: form.freq,
        interval: Number.isInteger(interval) ? interval : 0,
        byDay: form.freq === 'weekly' ? form.weekday : form.freq === 'monthly' ? parseDate(form.startDate).d : null,
        startDate: form.startDate,
        endDate: form.endDate,
      },
      mode: form.mode,
      isSubscription: form.isSubscription,
    };
  };
  const preview = input();
  const past = !params.id && preview && Number.isInteger(interval) && interval > 0 ? occurrences(preview.recurrence, form.startDate, today).length : 0;

  const save = () => {
    const i = input();
    if (!i) return setError('Enter the amount');
    if (!i.template.payee) return setError('Give it a name, like “Jio recharge” or “Rent”');
    try {
      if (params.id) updateRule(getCtx(), params.id, i);
      else createRule(getCtx(), i);
      showToast(params.id ? 'Recurring payment updated' : `Added: ${i.template.payee}, ${describe(i.recurrence).toLowerCase()}`);
      router.back();
    } catch (e) {
      setError(e instanceof ValidationError ? e.errors.join('\n') : String(e));
    }
  };

  return (
    <Screen modal title={params.id ? 'Recurring payment' : 'New recurring payment'} headerRight={<HeaderButton title="Cancel" onPress={() => router.back()} />} footer={<Button title="Save" onPress={save} />}>
      <Segmented
        options={[
          { value: 'expense', label: 'Expense' },
          { value: 'income', label: 'Income' },
          { value: 'transfer', label: 'Transfer' },
        ]}
        value={form.type}
        onChange={(type) => set({ type, categoryId: null })}
      />
      <Card style={{ gap: SPACE.lg, marginTop: SPACE.lg }}>
        <TextField label="Name" placeholder="e.g. Jio recharge, Rent, Allowance" value={form.name} onChangeText={(name) => set({ name })} autoCapitalize="sentences" testID="rule-name" />
        <TextField label="Amount" prefix="₹" keyboardType="numbers-and-punctuation" value={form.amount} onChangeText={(a) => set({ amount: a })} error={amount && !amount.ok ? amount.error : null} testID="rule-amount" />
        {form.type !== 'transfer' && (
          <View style={{ gap: SPACE.sm }}>
            <AppText variant="label" tone="secondary">Category</AppText>
            <Chip label={category ? (category.parentName ? `${category.parentName} › ${category.name}` : category.name) : 'Choose…'} icon={category?.icon ?? 'square.grid.2x2'} selected={!!category} onPress={() => setPickerOpen(true)} />
          </View>
        )}
      </Card>

      <SectionHeader title={form.type === 'transfer' ? 'From' : form.type === 'income' ? 'Into' : 'Paid from'} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACE.sm }}>
        {accounts.map((a) => (
          <Chip key={a.id} label={a.name} selected={form.accountId === a.id} onPress={() => set({ accountId: a.id })} />
        ))}
      </ScrollView>
      {form.type === 'transfer' && (
        <>
          <SectionHeader title="To" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACE.sm }}>
            {accounts
              .filter((a) => a.id !== form.accountId)
              .map((a) => (
                <Chip key={a.id} label={a.name} selected={form.toAccountId === a.id} onPress={() => set({ toAccountId: a.id })} />
              ))}
          </ScrollView>
        </>
      )}

      <SectionHeader title="Repeats" />
      <Segmented
        options={[
          { value: 'monthly', label: 'Monthly' },
          { value: 'weekly', label: 'Weekly' },
          { value: 'yearly', label: 'Yearly' },
          { value: 'daily', label: 'Daily' },
        ]}
        value={form.freq}
        onChange={(freq) => set({ freq })}
      />
      <Card style={{ gap: SPACE.md, marginTop: SPACE.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <AppText variant="callout">{form.freq === 'monthly' ? 'Starting (and on this day each month)' : 'Starting'}</AppText>
          <DateTimePicker value={new Date(`${form.startDate}T12:00:00`)} mode="date" display="compact" accentColor={colors.accent} onValueChange={(_e, d) => set({ startDate: iso(d) })} />
        </View>
        {form.freq === 'weekly' && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.xs }}>
            {WEEKDAYS.map((w, i) => (
              <Chip key={w} label={w} selected={form.weekday === i + 1} onPress={() => set({ weekday: i + 1 })} />
            ))}
          </View>
        )}
        <TextField label={`Every how many ${{ daily: 'days', weekly: 'weeks', monthly: 'months', yearly: 'years' }[form.freq]}?`} keyboardType="number-pad" value={form.interval} onChangeText={(t) => set({ interval: t })} testID="rule-interval" />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <AppText variant="callout">Ends</AppText>
          {form.endDate ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
              <DateTimePicker value={new Date(`${form.endDate}T12:00:00`)} mode="date" display="compact" accentColor={colors.accent} onValueChange={(_e, d) => set({ endDate: iso(d) })} />
              <Chip label="Never" onPress={() => set({ endDate: null })} />
            </View>
          ) : (
            <Chip label="Never · set an end" onPress={() => set({ endDate: form.startDate })} />
          )}
        </View>
        {preview && Number.isInteger(interval) && interval > 0 && <AppText variant="caption" tone="secondary">{describe(preview.recurrence)}</AppText>}
      </Card>

      <SectionHeader title="When it’s due" />
      <Segmented
        options={[
          { value: 'remind', label: 'Remind me' },
          { value: 'auto_post', label: 'Record it for me' },
        ]}
        value={form.mode}
        onChange={(mode) => set({ mode })}
      />
      <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.sm }}>
        {form.mode === 'remind'
          ? 'You’re reminded and confirm once paid. Best for bills that vary.'
          : 'Recorded by itself on the due date. Best for fixed amounts.'}
      </AppText>
      {past > 0 && (
        <AppText variant="caption" tone="warning" style={{ marginTop: SPACE.sm }}>
          {`⚠ It starts in the past: ${past} payment${past === 1 ? '' : 's'} up to today will ${form.mode === 'auto_post' ? 'be recorded straight away' : 'wait for you to confirm or skip'}. If you’ve already logged them, start from the next one instead.`}
        </AppText>
      )}

      <Card style={{ marginTop: SPACE.lg, flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
        <View style={{ flex: 1 }}>
          <AppText variant="body">It’s a subscription</AppText>
          <AppText variant="caption" tone="secondary">Shown with its cost per month and year.</AppText>
        </View>
        <Switch value={form.isSubscription} onValueChange={(isSubscription) => set({ isSubscription })} trackColor={{ true: colors.accent }} accessibilityLabel="It’s a subscription" />
      </Card>

      {error && (
        <AppText variant="callout" tone="expense" style={{ marginTop: SPACE.md }}>
          {`⚠ ${error}`}
        </AppText>
      )}

      {existing && (
        <View style={{ marginTop: SPACE.xl, gap: SPACE.sm }}>
          <Button title={existing.paused ? 'Resume' : 'Pause'} variant="secondary" onPress={() => setRulePaused(getCtx(), existing.id, !existing.paused)} />
          <Button
            title="Stop after today"
            variant="ghost"
            onPress={() => {
              endRule(getCtx(), existing.id, today);
              showToast(`${form.name || 'It'} won’t repeat after today. Past payments stay.`);
              router.back();
            }}
          />
          <AppText variant="caption" tone="secondary">Applies from the next payment.</AppText>
        </View>
      )}

      <CategoryPicker
        visible={pickerOpen}
        kind={form.type === 'income' ? 'income' : 'expense'}
        selectedId={form.categoryId}
        onClose={() => setPickerOpen(false)}
        onPick={(c) => {
          set({ categoryId: c.id });
          setPickerOpen(false);
        }}
      />
    </Screen>
  );
}

/** The same day next month (clamped to the month's length). */
function nextMonth(date: string): string {
  const { y, m, d } = parseDate(date);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return makeDate(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}
