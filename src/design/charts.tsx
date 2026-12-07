/**
 * Donut chart (spending by category): the total in the middle, nothing written around it. Slices
 * come from domain/chart.ts `pieSlices`. Tapping a slice selects it: it thickens, the others dim,
 * and the middle shows its name, share and amount (tap the middle to open its transactions).
 * Taps are worked out from their angle, not SVG hit-testing, which ignores strokes. The
 * legend rows below the chart are the accessible, 44 pt way in, and can highlight the same
 * selection through `selected` / `onSelect`. VoiceOver reads the chart as one summary sentence.
 */
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { percentText, type Slice } from '../domain/chart';
import type { Paise } from '../domain/money';
import { useLargeText } from './a11y';
import { AppText, Icon, Money, spokenAmount } from './components';
import { CHART_COLORS, SPACE } from './tokens';
import { useTheme } from './ThemeProvider';

const SIZE = 208;
const THICKNESS = 26;
const SELECTED_EXTRA = 8;
/** Gap between slices, as a fraction of a turn; slices thinner than three gaps are drawn without one. */
const GAP = 0.006;

/** An open arc from `a` to `b` (fractions of a turn, clockwise from 12 o'clock). */
function arcPath(c: number, r: number, a: number, b: number): string {
  const pt = (t: number) => {
    const angle = 2 * Math.PI * t - Math.PI / 2;
    return `${(c + r * Math.cos(angle)).toFixed(2)} ${(c + r * Math.sin(angle)).toFixed(2)}`;
  };
  return `M ${pt(a)} A ${r} ${r} 0 ${b - a > 0.5 ? 1 : 0} 1 ${pt(b)}`;
}

export interface PieSlice extends Slice {
  color: string;
  label: string;
  icon?: string | null;
  /** Opens the slice's transactions (from the middle of the chart, once the slice is selected). */
  onPress?: () => void;
}

export function PieChart({
  slices,
  total,
  caption,
  selected: controlled,
  onSelect,
}: {
  slices: PieSlice[];
  total: Paise;
  caption: string;
  /** The selected slice's key, when the parent highlights its legend row too. */
  selected?: string | null;
  onSelect?: (key: string | null) => void;
}) {
  const { colors } = useTheme();
  const [own, setOwn] = useState<string | null>(null);
  const selectedKey = controlled !== undefined ? controlled : own;
  const select = (key: string | null) => (onSelect ? onSelect(key) : setOwn(key));
  const sel = slices.find((s) => s.key === selectedKey) ?? null;
  const summary = `${spokenAmount(total)} ${caption}. ${slices.map((s) => `${s.label} ${percentText(s.tenths)}`).join(', ')}`;
  const c = SIZE / 2;
  const r = c - (THICKNESS + SELECTED_EXTRA) / 2;
  const inner = (r - THICKNESS / 2 - SELECTED_EXTRA / 2) * 2 - SPACE.md;

  return (
    <View style={{ alignItems: 'center', paddingVertical: SPACE.sm }}>
      {/* One touch target for the whole chart: the tap's angle and distance from the centre say what was hit. */}
      <Pressable
        accessible
        accessibilityRole="image"
        accessibilityLabel={summary}
        onPress={(e) => {
          const dx = e.nativeEvent.locationX - c;
          const dy = e.nativeEvent.locationY - c;
          const dist = Math.hypot(dx, dy);
          if (dist < r - THICKNESS / 2 - SELECTED_EXTRA) return sel?.onPress?.(); // the middle: open the selected slice's rows
          if (dist > c + SELECTED_EXTRA) return select(null);
          const turn = (Math.atan2(dx, -dy) / (2 * Math.PI) + 1) % 1;
          const hit = slices.find((s) => turn >= s.start && turn < s.end) ?? slices[slices.length - 1];
          select(hit && hit.key !== sel?.key ? hit.key : null);
        }}
        style={{ width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' }}
      >
        <Svg width={SIZE} height={SIZE} style={{ position: 'absolute' }} pointerEvents="none">
          {slices.length === 0 && <Circle cx={c} cy={c} r={r} stroke={colors.surfaceSunken} strokeWidth={THICKNESS} fill="none" />}
          {slices.length === 1 && (
            <Circle cx={c} cy={c} r={r} stroke={slices[0].color} strokeWidth={THICKNESS + (sel ? SELECTED_EXTRA : 0)} fill="none" />
          )}
          {slices.length > 1 &&
            slices.map((s) => {
              const gap = s.end - s.start > GAP * 3 ? GAP / 2 : 0;
              const on = sel?.key === s.key;
              return (
                <Path
                  key={s.key}
                  d={arcPath(c, r, s.start + gap, s.end - gap)}
                  stroke={s.color}
                  strokeWidth={THICKNESS + (on ? SELECTED_EXTRA : 0)}
                  strokeOpacity={sel && !on ? 0.3 : 1}
                  fill="none"
                />
              );
            })}
        </Svg>
        {sel ? (
          <View pointerEvents="none" style={{ width: inner, alignItems: 'center', gap: 2 }}>
            {sel.icon && <Icon name={sel.icon} size={18} color={sel.color} />}
            <AppText variant="caption" tone="secondary" numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ textAlign: 'center' }}>{sel.label}</AppText>
            <Money paise={sel.amount} variant="heading" />
            <AppText variant="caption" tone="secondary" tabular maxFontSizeMultiplier={1.2}>{percentText(sel.tenths)}</AppText>
          </View>
        ) : (
          <View pointerEvents="none" style={{ width: inner, alignItems: 'center', gap: 2 }}>
            <Money paise={total} variant="heading" />
            <AppText variant="caption" tone="secondary" maxFontSizeMultiplier={1.2} style={{ textAlign: 'center' }}>{caption}</AppText>
          </View>
        )}
      </Pressable>
    </View>
  );
}

/**
 * One line of a chart legend: marker, name, percent and amount. At the largest text sizes the name
 * gets its own line and the figures go underneath, instead of squeezing the name to "G…".
 */
export function LegendLine({ marker, label, percent, amount }: { marker: ReactNode; label: string; percent: string | null; amount: Paise }) {
  const large = useLargeText();
  const figures = (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: SPACE.sm }}>
      <AppText variant="caption" tone="secondary" tabular>{percent ?? ''}</AppText>
      <Money paise={amount} variant="callout" />
    </View>
  );
  return (
    <View style={{ gap: SPACE.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
        {marker}
        <AppText variant="callout" style={{ flex: 1 }} numberOfLines={large ? undefined : 1} maxFontSizeMultiplier={2}>
          {label}
        </AppText>
        {!large && figures}
      </View>
      {large && figures}
    </View>
  );
}

/** Slice colours by rank: the chart palette for the nine largest, grey for "everything else" and the rest. */
export function chartColor(rank: number, other: string): string {
  return rank < 9 ? CHART_COLORS[rank] : other;
}

/**
 * A week of spending as seven bars, one per day, the last one (today) in the accent colour. Heights
 * are relative to the week's largest day and stand on one baseline, so a quiet day is visibly small
 * and a day with nothing spent is just the line. No figures: the card that holds it opens the rows.
 */
export function WeekBars({ days, height = 64 }: { days: { key: string; label: string; value: number }[]; height?: number }) {
  const { colors } = useTheme();
  const max = Math.max(1, ...days.map((d) => d.value));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: SPACE.sm }} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {days.map((d, i) => {
        const today = i === days.length - 1;
        const h = d.value > 0 ? Math.max(3, Math.round((d.value / max) * height)) : 0;
        return (
          <View key={d.key} style={{ flex: 1, alignItems: 'center', gap: SPACE.xs }}>
            <View style={{ height, alignSelf: 'stretch', justifyContent: 'flex-end', borderBottomWidth: StyleSheet.hairlineWidth * 2, borderColor: colors.textTertiary }}>
              <View style={{ height: h, borderTopLeftRadius: 3, borderTopRightRadius: 3, backgroundColor: today ? colors.accent : colors.textTertiary, opacity: today ? 1 : 0.45 }} />
            </View>
            <AppText variant="caption" tone={today ? 'accent' : 'secondary'} maxFontSizeMultiplier={1.3}>{d.label}</AppText>
          </View>
        );
      })}
    </View>
  );
}
