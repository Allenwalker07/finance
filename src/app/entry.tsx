import * as Haptics from 'expo-haptics';
/**
 * Quick entry (spec §3A). Add or edit an expense, income or transfer in a few taps.
 * - The transaction id is created when the form opens, so a repeated Save can't duplicate it.
 * - Remembered values (account, date) are always visible; the account says why only when that tells the user
 *   something (a category's default, or the last one used).
 * - The form is autosaved as a draft; after a crash the next open offers to restore it.
 */
import DateTimePicker from '@react-native-community/datetimepicker';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, Chip, DemoBanner, Icon, IconTile } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { RADIUS, SPACE, TOUCH, TYPE } from '../design/tokens';
import { evaluateAmount, formatINR } from '../domain/money';
import { addDays, localToday } from '../domain/period';
import { CategoryPicker } from '../features/entry/CategoryPicker';
import { SplitSheet } from '../features/entry/SplitSheet';
import { emptySplit, planFor, type SplitState } from '../features/entry/splitForm';
import { Keypad } from '../features/entry/Keypad';
import { applyKey, displayAmount, exprFromPaise, hasOperator, type KeypadKey } from '../features/entry/keypadLogic';
import { askReopen } from '../features/close/reopen';
import { saveWarningText } from '../features/lowBalance/format';
import { alertText } from '../features/plan/format';
import { listAccounts, type AccountRow } from '../services/accountService';
import type { BudgetAlert } from '../services/budgetAlertService';
import { categoryPath, frequentCategories, getCategory, type CategoryRow } from '../services/categoryService';
import { PeriodClosedError, ValidationError } from '../services/context';
import { clearDraft, defaultAccount, findSimilarRecent, loadDraft, rememberAccount, saveDraft, type DefaultReason } from '../services/entryService';
import { saveWarning } from '../services/lowBalanceService';
import { getSetting } from '../services/setupService';
import { listPeople } from '../services/peopleService';
import { payeeCompletions, suggestCategory } from '../services/suggestService';
import { createTx, deleteTx, duplicateTx, txInputWithSplits, updateTx, type TxInput } from '../services/transactionService';
import { getCtx, takeBudgetAlerts, useLiveQuery } from '../state/appDb';
import { showToast } from '../state/toast';

type EntryType = 'expense' | 'income' | 'transfer';
type Form = {
  id: string;
  type: EntryType;
  expr: string;
  categoryId: string | null;
  accountId: string | null;
  accountReason: DefaultReason | 'chosen' | 'original' | null;
  toAccountId: string | null;
  date: string;
  note: string;
  /** Expense only: shared with people (see features/entry/splitForm.ts). */
  split: SplitState | null;
};

const DRAFT_KEY = 'entry';
/** Reasons worth saying next to "Account"; the first account, a tap, or an edit's own account go unsaid. */
const REASON_LABEL: Partial<Record<string, string>> = {
  category: 'default for this category',
  'last-used': 'last used',
};

function freshForm(type: EntryType = 'expense'): Form {
  const ctx = getCtx();
  const d = defaultAccount(ctx.db, null);
  return { id: ctx.newId(), type, expr: '', categoryId: null, accountId: d.accountId, accountReason: d.reason, toAccountId: null, date: localToday(), note: '', split: null };
}

function formFromTx(input: TxInput, keepId: boolean): Form {
  return {
    id: keepId ? input.id : getCtx().newId(),
    type: input.type as EntryType,
    expr: exprFromPaise(input.amount),
    categoryId: input.categoryId ?? null,
    accountId: input.accountId ?? null,
    accountReason: 'original',
    toAccountId: input.toAccountId ?? null,
    date: input.date,
    note: input.description ?? '',
    split: splitFromInput(input),
  };
}

/** An existing split, back into the sheet's form (always as amounts, so nothing is re-divided). */
function splitFromInput(input: TxInput): SplitState | null {
  const lines = input.splits ?? [];
  if (input.type !== 'expense' || lines.length === 0) return null;
  const myShare = exprFromPaise(input.shareAmount ?? 0);
  const iOwe = lines.find((l) => l.direction === 'i_owe');
  if (iOwe) return { ...emptySplit(), people: [iOwe.personId], payer: iOwe.personId, mode: 'custom', myShare };
  return { people: lines.map((l) => l.personId), payer: 'me', mode: 'custom', myShare, parts: Object.fromEntries(lines.map((l) => [l.personId, exprFromPaise(l.amount)])) };
}

function dateLabel(date: string, today: string) {
  if (date === today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric' });
}

export default function Entry() {
  const params = useLocalSearchParams<{ id?: string; duplicateOf?: string; type?: EntryType; /** Paise, from "Can I afford this?". */ amount?: string }>();
  const editing = !!params.id;
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const today = localToday();

  const [form, setForm] = useState<Form>(() => {
    const ctx = getCtx();
    if (params.id) return formFromTx(txInputWithSplits(ctx.db, params.id), true);
    if (params.duplicateOf) return { ...formFromTx(duplicateTx(ctx, params.duplicateOf, today), false), accountReason: 'original' };
    const fresh = freshForm(params.type ?? 'expense');
    const preset = Number(params.amount);
    return Number.isSafeInteger(preset) && preset > 0 ? { ...fresh, expr: exprFromPaise(preset) } : fresh;
  });
  const [original] = useState(() => (editing ? txInputWithSplits(getCtx().db, params.id!) : null));
  const [accountTouched, setAccountTouched] = useState(editing || !!params.duplicateOf);
  // A category chosen by the user is never replaced by a suggestion.
  const [categoryTouched, setCategoryTouched] = useState(editing || !!params.duplicateOf);
  const [suggested, setSuggested] = useState<string | null>(null);
  const [noteFocused, setNoteFocused] = useState(false);
  const [draft, setDraft] = useState(() => (editing || params.duplicateOf || params.amount ? null : loadDraft<Form>(getCtx().db, DRAFT_KEY)));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = (patch: Partial<Form>) => {
    setError(null);
    setForm((f) => ({ ...f, ...patch }));
  };

  const accounts = useLiveQuery((db) => listAccounts(db));
  const catKind = form.type === 'income' ? 'income' : 'expense';
  const frequent = useLiveQuery((db) => frequentCategories(db, catKind, today, 8), [catKind, today]);
  const selectedCat = useLiveQuery((db) => (form.categoryId ? getCategory(db, form.categoryId) : null), [form.categoryId]);
  const chips: CategoryRow[] = useMemo(
    () => (selectedCat && !frequent.some((c) => c.id === selectedCat.id) ? [selectedCat, ...frequent.slice(0, 7)] : frequent),
    [frequent, selectedCat],
  );

  const amount = evaluateAmount(form.expr);
  const pendingOp = /[+−×÷]$/.test(form.expr);
  const split = form.type === 'expense' && form.split?.people.length ? planFor(amount.ok ? amount.value : null, form.split) : null;
  const someoneElsePaid = !!split?.ok && !split.plan.iPaid;
  // In the order they were picked.
  const splitNames = useLiveQuery(
    (db) => {
      const names = new Map(listPeople(db, { includeArchived: true }).map((p) => [p.id, p.name]));
      return (form.split?.people ?? []).map((id) => names.get(id) ?? '…');
    },
    [form.split?.people.join(',') ?? ''],
  );

  // Autosave the new-entry form as a draft (cleared on save or cancel).
  useEffect(() => {
    if (editing) return;
    const db = getCtx().db;
    const t = setTimeout(() => {
      if (form.expr) saveDraft(db, DRAFT_KEY, form, new Date().toISOString());
      else clearDraft(db, DRAFT_KEY);
    }, 300);
    return () => clearTimeout(t);
  }, [form, editing]);

  const completions = useLiveQuery(
    (db) => (noteFocused && form.type !== 'transfer' ? payeeCompletions(db, form.note, catKind, 3) : []),
    [form.note, catKind, form.type, noteFocused],
  );

  /** Note typed: while the user hasn't picked a category, apply (or withdraw) the usual one for this payee. */
  const changeNote = (note: string) => {
    if (categoryTouched || form.type === 'transfer') return set({ note });
    const sug = note.trim().length >= 2 ? suggestCategory(getCtx().db, note, catKind) : null;
    if (sug) {
      if (sug.categoryId !== form.categoryId) applyCategory(getCategory(getCtx().db, sug.categoryId), { note });
      else set({ note });
      setSuggested(sug.reason);
    } else {
      set(suggested ? { note, categoryId: null } : { note });
      setSuggested(null);
    }
  };

  const applyCategory = (c: CategoryRow, extra: Partial<Form> = {}) => {
    const patch: Partial<Form> = { ...extra, categoryId: c.id };
    if (!accountTouched) {
      const d = defaultAccount(getCtx().db, c.id);
      patch.accountId = d.accountId;
      patch.accountReason = d.reason;
    }
    set(patch);
  };

  const pickCategory = (c: CategoryRow) => {
    setCategoryTouched(true);
    setSuggested(null);
    applyCategory(c);
  };

  const switchType = (type: EntryType) => {
    if (type === form.type) return;
    set({ type, categoryId: type === 'transfer' ? null : form.type === type ? form.categoryId : null, toAccountId: null, split: type === 'expense' ? form.split : null });
  };

  const canSave =
    amount.ok &&
    (!!form.accountId || someoneElsePaid) &&
    (split == null || split.ok) &&
    (form.type === 'transfer' ? !!form.toAccountId && form.toAccountId !== form.accountId : !!form.categoryId);

  const doSave = () => {
    if (!amount.ok) return;
    const ctx = getCtx();
    const input: TxInput = {
      id: form.id,
      type: form.type,
      date: form.date,
      amount: amount.value,
      accountId: form.accountId,
      toAccountId: form.type === 'transfer' ? form.toAccountId : null,
      categoryId: form.type === 'transfer' ? null : form.categoryId,
      description: form.note.trim() || null,
      // A split stores my share and who owes what; when someone else paid, no account moves.
      shareAmount: split?.ok ? split.plan.shareAmount : null,
      splits: split?.ok ? split.plan.lines : [],
    };
    if (someoneElsePaid) input.accountId = null;
    setSaving(true);
    try {
      if (editing && original) {
        const before = original;
        const { id, ...patch } = input;
        updateTx(ctx, id, patch);
        const alerts = takeBudgetAlerts();
        showToast(withAlerts('Changes saved', alerts), {
          tone: alerts.length ? 'warning' : 'normal',
          actions: [{ label: 'Undo', onPress: () => tryUndo(() => updateTx(ctx, before.id, withoutId(before))) }],
        });
      } else {
        const r = createTx(ctx, input);
        const alerts = takeBudgetAlerts();
        if (form.accountId) rememberAccount(ctx.db, form.accountId);
        clearDraft(ctx.db, DRAFT_KEY);
        const what = form.type === 'transfer' ? 'Transfer' : categoryPath(ctx.db, form.categoryId!).name;
        showToast(withAlerts(`${r.created ? 'Saved' : 'Already saved'} ${formatINR(amount.value)} · ${what}`, alerts), {
          tone: alerts.length ? 'warning' : 'normal',
          actions: [
            { label: 'Undo', onPress: () => tryUndo(() => deleteTx(ctx, input.id)) },
            { label: 'Add another', onPress: () => router.push('/entry') },
          ],
        });
      }
      router.back();
    } catch (e) {
      setSaving(false);
      if (e instanceof ValidationError) setError(e.errors.join('\n'));
      else if (e instanceof PeriodClosedError) askReopen(e, doSave);
      else setError(String(e));
    }
  };

  const save = () => {
    if (!canSave || saving || !amount.ok) return;
    const similar = editing
      ? null
      : findSimilarRecent(getCtx().db, { id: form.id, type: form.type, amount: amount.value, date: form.date, accountId: form.accountId, categoryId: form.categoryId }, new Date().toISOString());
    if (similar) {
      const mins = minutesSince(similar.created_at);
      Alert.alert('Similar entry already saved', `You saved the same amount, category and account ${mins} minute${mins === 1 ? '' : 's'} ago.`, [
        { text: 'Don’t save', style: 'cancel' },
        { text: 'Save anyway', onPress: checkBalance },
      ]);
    } else checkBalance();
  };

  // Low-balance warning (§6.4d): prompts, never blocks, like the duplicate warning.
  const checkBalance = () => {
    if (!amount.ok) return;
    const low = saveWarning(getCtx().db, {
      id: form.id,
      type: form.type,
      date: form.date,
      amount: amount.value,
      accountId: someoneElsePaid ? null : form.accountId,
      toAccountId: form.type === 'transfer' ? form.toAccountId : null,
    });
    if (!low) return doSave();
    const { title, message } = saveWarningText(low, getSetting<boolean>(getCtx().db, 'privacy_mode', false));
    Alert.alert(title, message, [
      { text: 'Don’t save', style: 'cancel' },
      { text: 'Save anyway', onPress: doSave },
    ]);
  };

  const cancel = () => {
    if (!editing) clearDraft(getCtx().db, DRAFT_KEY);
    router.back();
  };

  const saveLabel = !amount.ok
    ? 'Enter an amount'
    : form.type === 'transfer'
      ? `Save transfer ${formatINR(amount.value)}`
      : `${editing ? 'Save' : form.type === 'income' ? 'Save income' : 'Save expense'} ${formatINR(amount.value)}`;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: SPACE.lg, paddingBottom: insets.bottom + SPACE.sm }}>
      <DemoBanner top={0} />
      {/* Header: type switch + cancel */}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.lg, gap: SPACE.sm }}>
        <View style={{ flexDirection: 'row', flex: 1, backgroundColor: colors.surfaceSunken, borderRadius: RADIUS.pill, padding: 3 }}>
          {(['expense', 'income', 'transfer'] as EntryType[]).map((t) => {
            const sel = form.type === t;
            return (
              <Pressable
                key={t}
                onPress={() => switchType(t)}
                accessibilityRole="tab"
                accessibilityState={{ selected: sel }}
                testID={`type-${t}`}
                hitSlop={{ top: 4, bottom: 4 }}
                style={{ flex: 1, minHeight: 36, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: sel ? colors.surface : 'transparent' }}
              >
                <AppText variant="label" tone={sel ? 'primary' : 'secondary'} maxFontSizeMultiplier={1.4} numberOfLines={1}>
                  {t === 'expense' ? 'Expense' : t === 'income' ? 'Income' : 'Transfer'}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        <Pressable onPress={cancel} accessibilityRole="button" accessibilityLabel="Cancel" style={{ minHeight: TOUCH, minWidth: TOUCH, justifyContent: 'center', alignItems: 'flex-end' }}>
          <AppText variant="bodyStrong" tone="accent" maxFontSizeMultiplier={1.6}>Cancel</AppText>
        </Pressable>
      </View>

      {draft && (
        <View style={{ marginHorizontal: SPACE.lg, marginTop: SPACE.md, padding: SPACE.md, borderRadius: RADIUS.md, backgroundColor: colors.surfaceSunken, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
          <AppText variant="caption" tone="secondary" style={{ flex: 1 }}>
            {`Unsaved entry ${displayAmount(draft.value.expr)} from earlier`}
          </AppText>
          <Chip label="Restore" onPress={() => { setForm({ ...draft.value, id: getCtx().newId() }); setAccountTouched(true); setDraft(null); }} />
          <Chip label="Discard" onPress={() => { clearDraft(getCtx().db, DRAFT_KEY); setDraft(null); }} />
        </View>
      )}

      {/* Amount */}
      <View style={{ paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md, minHeight: 100, justifyContent: 'center', alignItems: 'center' }} accessibilityLiveRegion="polite">
        {hasOperator(form.expr) ? (
          <>
            <AppText variant="callout" tone="secondary" tabular numberOfLines={1}>{form.expr}</AppText>
            <AppText variant="hero" tabular tone={amount.ok ? 'primary' : 'tertiary'} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {amount.ok ? `= ${formatINR(amount.value)}` : pendingOp ? '= …' : '= ?'}
            </AppText>
          </>
        ) : (
          <AppText variant="hero" tabular tone={form.expr ? 'primary' : 'tertiary'} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={1.2} testID="amount-display">
            {displayAmount(form.expr)}
          </AppText>
        )}
        {!amount.ok && form.expr && !pendingOp && amount.error !== 'Enter an amount' && (
          <AppText variant="caption" tone="expense">{`⚠ ${amount.error}`}</AppText>
        )}
      </View>

      {/* Category (or From/To for transfers) */}
      {form.type === 'transfer' ? (
        <View style={{ gap: SPACE.xs }}>
          <AppText variant="caption" tone="secondary" style={{ paddingHorizontal: SPACE.lg }}>From</AppText>
          <AccountChips accounts={accounts} selected={form.accountId} onPick={(id) => { setAccountTouched(true); set({ accountId: id, accountReason: 'chosen', toAccountId: form.toAccountId === id ? null : form.toAccountId }); }} />
          <AppText variant="caption" tone="secondary" style={{ paddingHorizontal: SPACE.lg, marginTop: SPACE.xs }}>To</AppText>
          <AccountChips accounts={accounts} selected={form.toAccountId} exclude={form.accountId} onPick={(id) => set({ toAccountId: id })} />
        </View>
      ) : (
        <View style={{ gap: SPACE.xs }}>
          {/* Seven most-used categories and "All", in a grid: everything in view, nothing to swipe. */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: SPACE.lg - SPACE.xs, rowGap: SPACE.sm }}>
            {chips.slice(0, 7).map((c) => (
              <CategoryTile key={c.id} label={c.name} icon={c.icon ?? 'circle'} color={c.color} selected={form.categoryId === c.id} onPress={() => pickCategory(c)} />
            ))}
            <CategoryTile label="All" icon="square.grid.2x2.fill" onPress={() => setPickerOpen(true)} />
          </View>
          <AppText variant="caption" tone="secondary" style={{ paddingHorizontal: SPACE.lg, marginTop: SPACE.xs }}>
            {`Account${form.accountReason && REASON_LABEL[form.accountReason] ? ` · ${REASON_LABEL[form.accountReason]}` : ''}`}
          </AppText>
          {someoneElsePaid ? (
            <AppText variant="caption" tone="secondary" style={{ paddingHorizontal: SPACE.lg }}>No account: someone else paid</AppText>
          ) : (
            <AccountChips accounts={accounts} selected={form.accountId} onPick={(id) => { setAccountTouched(true); set({ accountId: id, accountReason: 'chosen' }); }} />
          )}
          {split && (
            <Pressable onPress={() => setSplitOpen(true)} accessibilityRole="button" testID="split-summary" style={{ paddingHorizontal: SPACE.lg, minHeight: TOUCH, justifyContent: 'center' }}>
              <AppText variant="caption" tone={split.ok ? 'accent' : 'warning'}>
                {split.ok
                  ? `Split with ${splitNames.join(', ')} · your share ${formatINR(split.plan.shareAmount)}${split.plan.iPaid ? ` · ${formatINR(split.plan.amount - split.plan.shareAmount)} owed to you` : ''}`
                  : `Split: ${split.error}`}
              </AppText>
            </Pressable>
          )}
        </View>
      )}

      {/* Date + note. The date row steps aside while a note is typed, so the payee suggestions under the note clear the keyboard. */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: SPACE.sm, flexGrow: 0, display: noteFocused ? 'none' : 'flex' }} contentContainerStyle={{ alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.lg }}>
        <Chip label="Today" selected={form.date === today} onPress={() => { set({ date: today }); setShowDatePicker(false); }} />
        <Chip label="Yesterday" selected={form.date === addDays(today, -1)} onPress={() => { set({ date: addDays(today, -1) }); setShowDatePicker(false); }} />
        <Chip
          label={form.date !== today && form.date !== addDays(today, -1) ? dateLabel(form.date, today) : 'Pick date'}
          icon="calendar"
          selected={form.date !== today && form.date !== addDays(today, -1)}
          onPress={() => setShowDatePicker((s) => !s)}
        />
        {form.type === 'expense' && (
          <Chip label={form.split?.people.length ? `Split · ${form.split.people.length + 1}` : 'Split…'} icon="person.2" selected={!!form.split?.people.length} onPress={() => setSplitOpen(true)} />
        )}
      </ScrollView>
      {showDatePicker && (
        <DateTimePicker
          value={new Date(`${form.date}T12:00:00`)}
          mode="date"
          display="inline"
          maximumDate={new Date(`${addDays(today, 365)}T12:00:00`)}
          accentColor={colors.accent}
          onValueChange={(_e, d) => {
            set({ date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` });
            setShowDatePicker(false);
          }}
        />
      )}
      <View style={{ marginHorizontal: SPACE.lg, marginTop: SPACE.sm, backgroundColor: colors.surfaceSunken, borderRadius: RADIUS.md, borderCurve: 'continuous', paddingHorizontal: SPACE.md, flexDirection: 'row', alignItems: 'center' }}>
        <Icon name="text.alignleft" size={16} color={colors.textSecondary} />
        <TextInput
          value={form.note}
          onChangeText={changeNote}
          placeholder={form.type === 'income' ? 'From whom? (optional)' : 'What was it? (optional)'}
          placeholderTextColor={colors.textTertiary}
          accessibilityLabel="Note"
          returnKeyType="done"
          maxLength={120}
          testID="entry-note"
          onFocus={() => setNoteFocused(true)}
          onBlur={() => setNoteFocused(false)}
          style={[TYPE.body, { flex: 1, minHeight: TOUCH, marginLeft: SPACE.sm, color: colors.text }]}
        />
      </View>
      {completions.length > 0 && (
        <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACE.sm, paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm }}>
          {completions.map((p) => (
            <Chip key={p} label={p} icon="clock.arrow.circlepath" onPress={() => changeNote(p)} />
          ))}
        </ScrollView>
      )}
      {suggested && form.categoryId && (
        <AppText variant="caption" tone="secondary" style={{ paddingHorizontal: SPACE.lg, marginTop: SPACE.xs }} testID="entry-suggestion">
          {`Category suggested: ${selectedCat?.name ?? ''} · ${suggested}`}
        </AppText>
      )}

      <View style={{ flex: 1 }} />

      {error && (
        <AppText variant="callout" tone="expense" style={{ paddingHorizontal: SPACE.lg, marginBottom: SPACE.sm }}>
          {`⚠ ${error}`}
        </AppText>
      )}
      <View style={{ paddingHorizontal: SPACE.lg, gap: SPACE.md }}>
        <Keypad onKey={(k: KeypadKey) => set({ expr: applyKey(form.expr, k) })} />
        <Button title={saveLabel} onPress={save} disabled={!canSave} loading={saving} />
      </View>

      <SplitSheet
        visible={splitOpen}
        total={amount.ok ? amount.value : null}
        value={form.split ?? emptySplit()}
        onClose={() => setSplitOpen(false)}
        onDone={(s) => {
          set({ split: s });
          setSplitOpen(false);
        }}
        onRemove={() => {
          set({ split: null });
          setSplitOpen(false);
        }}
      />
      <CategoryPicker
        visible={pickerOpen}
        kind={catKind}
        selectedId={form.categoryId}
        onClose={() => setPickerOpen(false)}
        onPick={(c) => {
          pickCategory(c);
          setPickerOpen(false);
        }}
      />
    </View>
  );
}

/** One cell of the category grid: the category's coloured tile with its name under it; a ring marks the chosen one. */
function CategoryTile({ label, icon, color, selected, onPress }: { label: string; icon: string; color?: string | null; selected?: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => ({ width: '25%', alignItems: 'center', gap: 2, paddingHorizontal: SPACE.xs, opacity: pressed ? 0.6 : 1 })}
    >
      <View style={{ padding: 2, borderRadius: RADIUS.md, borderCurve: 'continuous', borderWidth: 2, borderColor: selected ? colors.accent : 'transparent' }}>
        <IconTile name={icon} color={color} tint="gray" size={34} />
      </View>
      <AppText variant="caption" tone={selected ? 'accent' : 'secondary'} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} maxFontSizeMultiplier={1.2} style={{ textAlign: 'center', alignSelf: 'stretch' }}>
        {label}
      </AppText>
    </Pressable>
  );
}

function AccountChips({ accounts, selected, onPick, exclude }: { accounts: AccountRow[]; selected: string | null; onPick: (id: string) => void; exclude?: string | null }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACE.sm, paddingHorizontal: SPACE.lg }}>
      {accounts
        .filter((a) => a.id !== exclude)
        .map((a) => (
          <Chip key={a.id} label={a.name} selected={selected === a.id} onPress={() => onPick(a.id)} icon={a.type === 'cash' ? 'banknote' : 'building.columns'} />
        ))}
    </ScrollView>
  );
}

/** Called only from the Save handler. */
function withAlerts(message: string, alerts: BudgetAlert[]): string {
  return [message, ...alerts.map((a) => `⚠ ${alertText(a)}`)].join('\n');
}

function minutesSince(iso: string): number {
  return Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 60_000));
}

function withoutId(t: TxInput): Omit<TxInput, 'id'> {
  const { id: _omit, ...rest } = t;
  return rest;
}

function tryUndo(fn: () => void) {
  try {
    fn();
    showToast('Undone');
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), { tone: 'error' });
  }
}
