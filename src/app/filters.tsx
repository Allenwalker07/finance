/** Activity filters: type, account, category, tag, amount range and month; save as a named filter. */
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';

import { AppText, Button, Chip, HeaderButton, Screen, SectionHeader, TextField } from '../design/components';
import { SPACE } from '../design/tokens';
import type { TxType } from '../domain/ledger';
import { formatINR, parseAmount } from '../domain/money';
import { CategoryPicker } from '../features/entry/CategoryPicker';
import { listAccounts } from '../services/accountService';
import { categoryPath } from '../services/categoryService';
import { ValidationError } from '../services/context';
import { activeFilterCount, EMPTY_FILTER, saveFilter, type FilterState, type RangeChoice } from '../services/savedFilterService';
import { listTags } from '../services/tagService';
import { setActivityFilter, useActivityFilter } from '../state/activityFilter';
import { getCtx, useLiveQuery } from '../state/appDb';
import { showToast } from '../state/toast';

const TYPES: { label: string; types: TxType[] }[] = [
  { label: 'Expenses', types: ['expense'] },
  { label: 'Income', types: ['income'] },
  { label: 'Transfers', types: ['transfer'] },
  { label: 'Adjustments', types: ['adjustment'] },
];
const RANGES: { value: RangeChoice; label: string }[] = [
  { value: 'all', label: 'Any time' },
  { value: 'this-month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
];

function Row({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACE.sm }}>
      {children}
    </ScrollView>
  );
}

const toText = (p: number | null) => (p == null ? '' : String(p / 100));

export default function Filters() {
  const f = useActivityFilter();
  const set = (patch: Partial<FilterState>) => setActivityFilter((cur) => ({ ...cur, ...patch }));
  const accounts = useLiveQuery((db) => listAccounts(db));
  const tags = useLiveQuery((db) => listTags(db));
  const catName = useLiveQuery((db) => (f.categoryId ? categoryPath(db, f.categoryId).name : null), [f.categoryId]);
  const [picker, setPicker] = useState(false);
  const [minText, setMinText] = useState(toText(f.minAmount));
  const [maxText, setMaxText] = useState(toText(f.maxAmount));
  const [amountError, setAmountError] = useState<string | null>(null);

  const applyAmounts = (minT: string, maxT: string) => {
    const read = (t: string) => {
      if (!t.trim()) return { ok: true as const, value: null };
      const p = parseAmount(t);
      return p.ok && p.value >= 0 ? { ok: true as const, value: p.value } : { ok: false as const };
    };
    const lo = read(minT);
    const hi = read(maxT);
    if (!lo.ok || !hi.ok) return setAmountError('Enter amounts like 250 or 1,250.50');
    if (lo.value != null && hi.value != null && lo.value > hi.value) return setAmountError('The minimum is more than the maximum');
    setAmountError(null);
    set({ minAmount: lo.value, maxAmount: hi.value });
  };

  const save = () =>
    Alert.prompt('Save filter', 'Name it so you can apply it with one tap.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Save',
        onPress: (name?: string) => {
          try {
            saveFilter(getCtx(), name ?? '', f);
            showToast(`Saved filter “${(name ?? '').trim()}”`);
          } catch (e) {
            showToast(e instanceof ValidationError ? e.errors.join(' ') : String(e), { tone: 'error' });
          }
        },
      },
    ]);

  const typeKey = f.types.join(',');
  return (
    <Screen
      modal
      title="Filters"
      headerRight={<HeaderButton title="Done" onPress={() => router.back()} testID="filters-done" />}
      footer={
        <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
          <Button
            title="Clear all"
            variant="secondary"
            onPress={() => {
              setActivityFilter({ ...EMPTY_FILTER, search: f.search });
              setMinText('');
              setMaxText('');
            }}
            style={{ flex: 1 }}
          />
          <Button title="Save filter" variant="secondary" icon="bookmark" disabled={activeFilterCount(f) === 0} onPress={save} style={{ flex: 1 }} />
        </View>
      }
    >
      <SectionHeader title="Type" />
      <Row>
        {TYPES.map((t) => (
          <Chip key={t.label} label={t.label} selected={typeKey === t.types.join(',')} onPress={() => set({ types: typeKey === t.types.join(',') ? [] : t.types })} />
        ))}
      </Row>

      <SectionHeader title="When" />
      <Row>
        {RANGES.map((r) => (
          <Chip key={r.value} label={r.label} selected={f.range === r.value} onPress={() => set({ range: r.value })} />
        ))}
      </Row>

      <SectionHeader title="Account" />
      <Row>
        <Chip label="Any" selected={!f.accountId} onPress={() => set({ accountId: null })} />
        {accounts.map((a) => (
          <Chip key={a.id} label={a.name} selected={f.accountId === a.id} onPress={() => set({ accountId: a.id })} />
        ))}
      </Row>

      <SectionHeader title="Category" />
      <Row>
        <Chip label="Any" selected={!f.categoryId} onPress={() => set({ categoryId: null })} />
        <Chip label={catName ?? 'Choose…'} icon="square.grid.2x2" selected={!!f.categoryId} onPress={() => setPicker(true)} />
      </Row>
      <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.xs }}>
        A main category also includes its subcategories.
      </AppText>

      {tags.length > 0 && (
        <>
          <SectionHeader title="Tag" />
          <Row>
            <Chip label="Any" selected={!f.tagId} onPress={() => set({ tagId: null })} />
            {tags.map((t) => (
              <Chip key={t.id} label={`#${t.name}`} selected={f.tagId === t.id} onPress={() => set({ tagId: t.id })} />
            ))}
          </Row>
        </>
      )}

      <SectionHeader title="Amount" />
      <View style={{ flexDirection: 'row', gap: SPACE.md }}>
        <TextField
          label="At least"
          prefix="₹"
          keyboardType="decimal-pad"
          value={minText}
          onChangeText={(t) => setMinText(t)}
          onEndEditing={() => applyAmounts(minText, maxText)}
          testID="filter-min"
          style={{ flex: 1 }}
        />
        <TextField
          label="At most"
          prefix="₹"
          keyboardType="decimal-pad"
          value={maxText}
          onChangeText={(t) => setMaxText(t)}
          onEndEditing={() => applyAmounts(minText, maxText)}
          testID="filter-max"
          style={{ flex: 1 }}
        />
      </View>
      <AppText variant="caption" tone={amountError ? 'expense' : 'secondary'} style={{ marginTop: SPACE.xs }}>
        {amountError
          ? `⚠ ${amountError}`
          : f.minAmount != null || f.maxAmount != null
            ? `Showing ${f.minAmount != null ? `from ${formatINR(f.minAmount)}` : ''}${f.minAmount != null && f.maxAmount != null ? ' ' : ''}${f.maxAmount != null ? `up to ${formatINR(f.maxAmount)}` : ''} · split bills use your share`
            : 'Split bills are matched on your share.'}
      </AppText>

      <CategoryPicker
        visible={picker}
        kind="expense"
        selectedId={f.categoryId}
        onClose={() => setPicker(false)}
        onPick={(c) => {
          set({ categoryId: c.id });
          setPicker(false);
        }}
      />
    </Screen>
  );
}
