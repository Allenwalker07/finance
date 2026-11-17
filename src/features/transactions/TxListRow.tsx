import { router } from 'expo-router';
import { memo } from 'react';
import { Keyboard, Pressable, View } from 'react-native';

import { useLargeText } from '../../design/a11y';
import { AppText, IconTile, Money, spokenAmount, type MoneyKind } from '../../design/components';
import { formatINR } from '../../domain/money';
import { SPACE, TOUCH } from '../../design/tokens';
import { activityTitle, type ActivityRow } from '../../services/activityQueries';

const TYPE_ICON: Record<string, string> = {
  transfer: 'arrow.left.arrow.right',
  adjustment: 'slider.horizontal.3',
  lend: 'arrow.up.right',
  borrow: 'arrow.down.left',
  repay_in: 'arrow.down.left',
  repay_out: 'arrow.up.right',
  write_off: 'xmark.circle',
};

export function moneyKindFor(r: ActivityRow): MoneyKind {
  // Lending, borrowing and repayments move money but are never spending or income (accounting rule 3).
  if (r.type === 'lend' || r.type === 'repay_out') return 'out';
  if (r.type === 'borrow' || r.type === 'repay_in') return 'in';
  if (r.type === 'expense' || r.type === 'write_off') return 'expense';
  if (r.type === 'income') return r.income_class === 'refund' ? 'in' : 'income';
  if (r.type === 'transfer') return 'transfer';
  return 'plain';
}

/** Second line: what kind of money movement, and where. */
export function activitySubtitle(r: ActivityRow): string {
  const cat = r.category_name ? (r.parent_category_name ? `${r.parent_category_name} › ${r.category_name}` : r.category_name) : null;
  if (r.type === 'transfer') return 'Transfer';
  const parts = [cat ?? (r.type === 'adjustment' ? 'Adjustment' : null), r.account_name].filter(Boolean);
  if (r.share_amount != null && r.share_amount !== r.amount) parts.push('split');
  return parts.join(' · ');
}

/**
 * One transaction in a list. In a drill-down, `contribution` replaces the amount with what the row
 * adds to that total (e.g. a refund shows −₹400 inside "Expenses").
 */
// Memoised: live queries keep an unchanged row's object (state/share.ts), so after a save only the
// rows that changed re-render.
export const TxListRow = memo(function TxListRow({ row, onPress, contribution }: { row: ActivityRow; onPress?: () => void; contribution?: number }) {
  const title = activityTitle(row);
  const subtitle = activitySubtitle(row);
  const large = useLargeText(); // stack the amount under the name, with no truncation
  const amount = <RowAmount row={row} contribution={contribution} large={large} />;
  return (
    <Pressable
      onPress={
        onPress ??
        (() => {
          Keyboard.dismiss(); // otherwise iOS refocuses the search box when the detail closes
          router.push({ pathname: '/tx/[id]', params: { id: row.id } });
        })
      }
      accessibilityRole="button"
      accessibilityLabel={
        contribution != null
          ? `${title}, ${subtitle}, ${contribution < 0 ? 'subtracts' : 'adds'} ${spokenAmount(Math.abs(contribution))}`
          : `${title}, ${subtitle}, ${{ expense: 'expense', income: 'income', transfer: 'transfer', balance: '', plain: '', delta: '', out: 'money out', in: 'money in' }[moneyKindFor(row)]} ${spokenAmount(row.share_amount ?? row.amount)}`
      }
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: SPACE.md,
        minHeight: TOUCH + 12,
        paddingVertical: SPACE.sm,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      {/* The category's own colour, solid, like an iOS Settings tile; grey for rows without a category. */}
      <IconTile name={row.category_icon ?? TYPE_ICON[row.type] ?? 'circle'} color={row.category_color} tint="gray" size={40} />
      <View style={{ flex: 1 }}>
        <AppText variant="bodyStrong" numberOfLines={large ? undefined : 1}>
          {title}
        </AppText>
        <AppText variant="caption" tone="secondary" numberOfLines={large ? undefined : 1}>
          {subtitle}
        </AppText>
        {large && amount}
      </View>
      {!large && amount}
    </Pressable>
  );
});

function RowAmount({ row, contribution, large }: { row: ActivityRow; contribution?: number; large: boolean }) {
  return (
    <View style={{ alignItems: large ? 'flex-start' : 'flex-end' }}>
      {contribution != null ? (
        <Money paise={contribution} kind="delta" variant="bodyStrong" />
      ) : (
        <Money paise={row.share_amount ?? row.amount} kind={moneyKindFor(row)} variant="bodyStrong" />
      )}
      {contribution == null && row.share_amount != null && row.share_amount !== row.amount && (
        <AppText variant="caption" tone="secondary" tabular>{`of ${formatINR(row.amount)}`}</AppText>
      )}
    </View>
  );
}
