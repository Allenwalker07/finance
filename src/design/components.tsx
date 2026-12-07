/**
 * Component kit. Screens compose these; colours, type and spacing come only from tokens.
 * Accessibility: 44 pt minimum targets, Dynamic Type (allowFontScaling), screen-reader labels on
 * every amount, and signs/icons — never colour alone — for income, expense and warnings.
 */
import * as Haptics from 'expo-haptics';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { formatINR, type Paise } from '../domain/money';
import { divRound } from '../domain/summary';
import { requestExitDemo, useDataSet } from '../state/dataSet';
import { useLargeText, useReducedMotion } from './a11y';
import { useTheme } from './ThemeProvider';
import { HERO_TRACK, ON_HERO, ON_HERO_MUTED, PAGE, RADIUS, SPACE, TINTS, TOUCH, TYPE, type Palette, type TintName, type TypeVariant } from './tokens';

export type Tone = 'primary' | 'secondary' | 'tertiary' | 'accent' | 'income' | 'expense' | 'warning' | 'onAccent' | 'onHero' | 'onHeroMuted';

/**
 * Dynamic Type: body text grows with the user's setting all the way, but already-large text stops
 * growing where it would break words ("Activit/y" at the largest size), as in Apple's own apps.
 */
const MAX_SCALE: Partial<Record<TypeVariant, number>> = { hero: 1.3, title: 1.5, heading: 2, keypad: 1.4, eyebrow: 1.6 };

export function AppText({
  variant = 'body',
  tone = 'primary',
  tabular,
  style,
  children,
  ...rest
}: {
  variant?: TypeVariant;
  tone?: Tone;
  tabular?: boolean;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  numberOfLines?: number;
  accessibilityLabel?: string;
  accessibilityRole?: 'header' | 'text';
  maxFontSizeMultiplier?: number;
  adjustsFontSizeToFit?: boolean;
  minimumFontScale?: number;
  testID?: string;
}) {
  const maxFontSizeMultiplier = rest.maxFontSizeMultiplier ?? MAX_SCALE[variant];
  const { colors } = useTheme();
  const toneColor: Record<Tone, string> = {
    primary: colors.text,
    secondary: colors.textSecondary,
    tertiary: colors.textTertiary,
    accent: colors.accent,
    income: colors.income,
    expense: colors.expense,
    warning: colors.warning,
    onAccent: colors.onAccent,
    onHero: ON_HERO,
    onHeroMuted: ON_HERO_MUTED,
  };
  return (
    <Text
      allowFontScaling
      style={[TYPE[variant], { color: toneColor[tone] }, tabular && styles.tabular, style]}
      {...rest}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
    >
      {children}
    </Text>
  );
}

/**
 * `delta`: a signed contribution to a total (+₹80 / −₹400), used in drill-downs.
 * `out` / `in`: money leaving or entering an account that is neither spending nor income (lending,
 * borrowing, repayments). Signed, but neutral in colour and never called "expense" or "income".
 */
export type MoneyKind = 'expense' | 'income' | 'transfer' | 'balance' | 'plain' | 'delta' | 'out' | 'in';

/** Screen-reader wording for an amount: "minus 80 rupees 50 paise". */
export function spokenAmount(paise: Paise): string {
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  return `${paise < 0 ? 'minus ' : ''}${rupees} rupees${p ? ` ${p} paise` : ''}`;
}

/**
 * Balance count-up (spec J3 motion): eases from what was last on screen to `target` in 600 ms, in
 * whole paise (integer maths, like every other amount). Off with Reduce Motion.
 */
function useCountUp(target: Paise, enabled: boolean): Paise {
  const shown = useRef<Paise>(0);
  const [frame, setFrame] = useState<Paise | null>(() => (enabled && target !== 0 ? 0 : null));
  useEffect(() => {
    const from = shown.current;
    if (!enabled || from === target) {
      shown.current = target;
      return;
    }
    const start = performance.now();
    let id = requestAnimationFrame(function step(now) {
      const p = Math.min(1, (now - start) / 600);
      const permille = Math.round((1 - (1 - p) ** 3) * 1000); // ease-out: a progress fraction, not money
      const v = permille >= 1000 ? target : from + divRound((target - from) * permille, 1000);
      shown.current = v;
      setFrame(v === target ? null : v);
      if (v !== target) id = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(id);
  }, [target, enabled]);
  return enabled ? (frame ?? target) : target;
}

/**
 * A money amount. Expenses show "−", income "+", transfers "⇄"; a negative balance shows "−" with
 * the warning tone. Digits are tabular so they never jump. `countUp` animates changes (hero
 * balances only); VoiceOver always reads the final amount.
 */
export function Money({
  paise: target,
  kind = 'plain',
  variant = 'body',
  style,
  hidden,
  countUp,
  onHero,
}: {
  paise: Paise;
  kind?: MoneyKind;
  variant?: TypeVariant;
  style?: StyleProp<TextStyle>;
  /** On the hero gradient: always white. The sign, never the colour, says which way the money went. */
  onHero?: boolean;
  /** Privacy mode: show ₹•••• */
  hidden?: boolean;
  countUp?: boolean;
}) {
  const reduced = useReducedMotion();
  const { colors } = useTheme();
  const paise = useCountUp(target, !!countUp && !hidden && !reduced);
  let text: string;
  let tone: Tone = 'primary';
  let spoken = spokenAmount(target);
  if (hidden) {
    text = '₹••••';
    spoken = 'Amount hidden';
  } else if (kind === 'expense') {
    text = formatINR(-Math.abs(paise));
    tone = 'expense';
    spoken = `Expense ${spokenAmount(Math.abs(target))}`;
  } else if (kind === 'income') {
    text = formatINR(Math.abs(paise), { plusSign: true });
    tone = 'income';
    spoken = `Income ${spokenAmount(Math.abs(target))}`;
  } else if (kind === 'transfer') {
    text = `⇄ ${formatINR(Math.abs(paise))}`;
    tone = 'secondary';
    spoken = `Transfer ${spokenAmount(Math.abs(target))}`;
  } else if (kind === 'out' || kind === 'in') {
    text = formatINR(kind === 'out' ? -Math.abs(paise) : Math.abs(paise), { plusSign: kind === 'in' });
    tone = 'secondary';
    spoken = `Money ${kind} ${spokenAmount(Math.abs(target))}`;
  } else if (kind === 'delta') {
    text = formatINR(paise, { plusSign: true });
    spoken = `${target < 0 ? 'subtracts' : 'adds'} ${spokenAmount(Math.abs(target))}`;
  } else {
    text = formatINR(paise);
    if (kind === 'balance' && target < 0) tone = 'warning';
  }
  // Passbook figures: on big amounts the paise sit smaller (and, in neutral tones, lighter), so the
  // rupees lead and ₹25,700.50 reads alongside ₹18,400. VoiceOver still reads the whole amount.
  const paiseScale = PASSBOOK[variant];
  const split = !hidden && paiseScale ? /^(.*)(\.\d\d)$/.exec(text) : null;
  const finalTone = onHero ? 'onHero' : tone;
  const paiseColor = finalTone === 'onHero' ? ON_HERO_MUTED : finalTone === 'primary' ? colors.textSecondary : undefined;
  return (
    // Large text sizes: an amount shrinks to fit rather than being cut off with "…".
    <AppText variant={variant} tone={finalTone} tabular style={style} accessibilityLabel={spoken} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
      {split ? (
        <>
          {split[1]}
          <Text style={{ fontSize: Math.round(TYPE[variant].fontSize * paiseScale!), color: paiseColor }}>{split[2]}</Text>
        </>
      ) : (
        text
      )}
    </AppText>
  );
}

/** The figure sizes whose paise are set small (see Money), and how small; row amounts less so, to stay legible. */
const PASSBOOK: Partial<Record<TypeVariant, number>> = { hero: 0.6, title: 0.6, heading: 0.6, bodyStrong: 0.76 };

/**
 * An SF Symbol. Decorative: hidden from VoiceOver, which otherwise reads a symbol's own name into
 * the row's label ("People & money owed, Forward" for a chevron). The words beside it carry the meaning.
 */
/** SF Symbol names are plain ASCII ("fork.knife"); anything else, like "🍜", is drawn as an emoji. */
const isEmoji = (name: string) => /[^\x00-\x7F]/.test(name);

export function Icon({ name, size = 22, color, style, weight }: { name: string; size?: number; color?: string; style?: StyleProp<ViewStyle>; weight?: 'regular' | 'medium' | 'semibold' | 'bold' }) {
  const { colors } = useTheme();
  if (isEmoji(name))
    return (
      <View style={[{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }, style]} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Text allowFontScaling={false} style={{ fontSize: Math.round(size * 0.85), lineHeight: size }}>
          {name}
        </Text>
      </View>
    );
  return (
    <SymbolView
      name={name as SFSymbol}
      size={size}
      tintColor={color ?? colors.text}
      weight={weight}
      style={[{ width: size, height: size }, style]}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

export function Card({ children, style, onPress, accessibilityLabel }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; accessibilityLabel?: string }) {
  const { colors } = useTheme();
  const base: ViewStyle = {
    backgroundColor: colors.surface,
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
    padding: SPACE.lg,
  };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [base, pressed && { opacity: 0.7 }, style]}
    >
      {children}
    </Pressable>
  );
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  disabled,
  loading,
  icon,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  loading?: boolean;
  icon?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const bg = { primary: colors.accent, secondary: colors.surfaceSunken, ghost: 'transparent', danger: colors.surfaceSunken }[variant];
  const fg = { primary: colors.onAccent, secondary: colors.text, ghost: colors.accent, danger: colors.danger }[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      onPress={() => {
        if (inactive) return;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      accessibilityLabel={title}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, opacity: inactive ? 0.4 : pressed ? 0.75 : 1, transform: [{ scale: pressed && !inactive ? 0.98 : 1 }] },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.row}>
          {icon && <Icon name={icon} size={18} color={fg} style={{ marginRight: SPACE.sm }} />}
          {/* Large text: shrink to fit rather than split a word ("Sta/rt") in a narrow button. */}
          <AppText variant="bodyStrong" style={{ color: fg, textAlign: 'center', flexShrink: 1 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.4}>
            {title}
          </AppText>
        </View>
      )}
    </Pressable>
  );
}

export function TextField({
  label,
  error,
  hint,
  prefix,
  style,
  ...input
}: TextInputProps & { label: string; error?: string | null; hint?: string; prefix?: string }) {
  const { colors } = useTheme();
  const ref = useRef<TextInput>(null);
  return (
    <View style={style as StyleProp<ViewStyle>}>
      {/* Tapping the label focuses the field; hidden from VoiceOver because the input carries the label. */}
      <Pressable onPress={() => ref.current?.focus()} accessible={false}>
        <AppText variant="label" tone="secondary" style={{ marginBottom: SPACE.xs }}>
          {label}
        </AppText>
      </Pressable>
      <Pressable
        onPress={() => ref.current?.focus()}
        accessible={false}
        style={[
          styles.field,
          { backgroundColor: colors.surfaceSunken, borderColor: error ? colors.danger : 'transparent' },
        ]}
      >
        {prefix && (
          <AppText variant="body" tone="secondary" style={{ marginRight: SPACE.xs }}>
            {prefix}
          </AppText>
        )}
        <TextInput
          ref={ref}
          allowFontScaling
          placeholderTextColor={colors.textTertiary}
          accessibilityLabel={label}
          accessibilityHint={error ? `Error: ${error}` : hint}
          returnKeyType="done"
          // Amounts and short names (HDFC, SBI) must never be "corrected" by iOS.
          autoCorrect={input.keyboardType ? false : input.autoCorrect}
          spellCheck={input.keyboardType ? false : input.spellCheck}
          style={[TYPE.body, styles.tabular, { flex: 1, color: colors.text, minHeight: TOUCH }]}
          {...input}
        />
      </Pressable>
      {error ? (
        <AppText variant="caption" tone="expense" style={{ marginTop: SPACE.xs }} accessibilityRole="text">
          {`⚠ ${error}`}
        </AppText>
      ) : hint ? (
        <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.xs }}>
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  onLongPress,
  icon,
  hint,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  icon?: string;
  hint?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        onPress();
      }}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      accessibilityLabel={label}
      accessibilityHint={hint}
      hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
      style={[
        styles.chip,
        { backgroundColor: selected ? colors.accent : colors.surfaceSunken },
      ]}
    >
      {icon && <Icon name={icon} size={16} color={selected ? colors.onAccent : colors.textSecondary} style={{ marginRight: SPACE.xs }} />}
      <AppText variant="label" style={{ color: selected ? colors.onAccent : colors.text }}>
        {label}
      </AppText>
    </Pressable>
  );
}

function useKeyboardVisible() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardWillShow', () => setVisible(true));
    const hide = Keyboard.addListener('keyboardWillHide', () => setVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return visible;
}

/**
 * Scrollable page with safe-area padding and an optional large title.
 * Keyboard: the scroll view insets itself and keeps the focused field visible. A footer either
 * hides while typing (long forms, default) or rides above the keyboard (`footerAboveKeyboard`,
 * for short screens whose primary action must stay reachable).
 */
export function Screen({
  title,
  subtitle,
  eyebrow,
  header: customHeader,
  children,
  footer,
  footerAboveKeyboard = false,
  headerRight,
  scroll = true,
  inSheet = false,
  modal = false,
}: {
  title?: string;
  subtitle?: string;
  /** A small capitalised line above the title (a date, a month). */
  eyebrow?: string;
  /** Replaces the title block (Home's greeting, the Welcome page). */
  header?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  footerAboveKeyboard?: boolean;
  headerRight?: ReactNode;
  scroll?: boolean;
  /** Content of a formSheet: iOS sheets don't size a ScrollView child, and need no status-bar inset. */
  inSheet?: boolean;
  /** Content of a card-style modal: it never sits under the status bar, so no top inset. */
  modal?: boolean;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardVisible();
  const demo = useDataSet() !== 'real';
  const header = customHeader ? (
    <View style={{ marginBottom: SPACE.lg }}>{customHeader}</View>
  ) : title ? (
    <View style={[styles.row, { justifyContent: 'space-between', gap: SPACE.md, marginBottom: SPACE.lg }]}>
      <View style={{ flex: 1 }}>
        {eyebrow && (
          <AppText variant="eyebrow" tone="secondary" style={{ marginBottom: 2 }}>
            {eyebrow.toUpperCase()}
          </AppText>
        )}
        <AppText variant="title" accessibilityRole="header">
          {title}
        </AppText>
        {subtitle && (
          <AppText variant="callout" tone="secondary" style={{ marginTop: SPACE.xs }}>
            {subtitle}
          </AppText>
        )}
      </View>
      {headerRight}
    </View>
  ) : null;
  const pad = {
    paddingTop: demo ? SPACE.lg : (inSheet || modal ? 0 : insets.top) + (modal ? SPACE.xl : SPACE.lg),
    paddingHorizontal: PAGE,
    // Tab screens: clear the floating tab bar and the Add button.
    paddingBottom: inSheet ? SPACE.lg : insets.bottom + 140,
  };
  if (inSheet) scroll = false;
  const showFooter = footer && (footerAboveKeyboard || !keyboardVisible);
  const body = (
    <>
      {demo && <DemoBanner top={inSheet || modal ? SPACE.lg : insets.top + SPACE.sm} />}
      {scroll ? (
        <ScrollView
          contentContainerStyle={pad}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets={!footerAboveKeyboard}
        >
          {header}
          {children}
        </ScrollView>
      ) : (
        <View style={[pad, { flex: 1 }]}>
          {header}
          {children}
        </View>
      )}
      {showFooter && (
        <View
          style={{
            paddingHorizontal: PAGE,
            paddingBottom: (keyboardVisible ? 0 : insets.bottom) + SPACE.md,
            paddingTop: SPACE.md,
            backgroundColor: colors.bg,
          }}
        >
          {footer}
        </View>
      )}
    </>
  );
  return footerAboveKeyboard ? (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.bg }}>
      {body}
    </KeyboardAvoidingView>
  ) : (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>{body}</View>
  );
}

/**
 * Shown on every screen while the demo (or timing) dataset is open, so sample figures can never be
 * mistaken for real ones. `top` is the space above it (the status bar on tab screens).
 */
export function DemoBanner({ top }: { top: number }) {
  const { colors } = useTheme();
  const set = useDataSet();
  if (set === 'real') return null;
  return (
    <View style={{ paddingTop: top, paddingHorizontal: PAGE, backgroundColor: colors.bg }}>
      <View
        style={[styles.row, { gap: SPACE.sm, paddingLeft: SPACE.md, borderRadius: RADIUS.md, borderCurve: 'continuous', borderWidth: 1.5, borderColor: colors.warning, backgroundColor: colors.surface }]}
      >
        <Icon name={set === 'demo' ? 'theatermasks' : 'gauge.with.dots.needle.67percent'} size={18} color={colors.warning} />
        <AppText variant="label" style={{ flex: 1, paddingVertical: SPACE.sm }} accessibilityRole="header" maxFontSizeMultiplier={1.4}>
          {set === 'demo' ? 'DEMO · sample data. Your own data is safe.' : 'TIMING DATA · 10,000 test rows. Your own data is safe.'}
        </AppText>
        <Pressable
          onPress={requestExitDemo}
          accessibilityRole="button"
          accessibilityLabel={set === 'demo' ? 'Exit demo' : 'Exit timing data'}
          testID="exit-demo"
          style={{ minHeight: TOUCH, paddingHorizontal: SPACE.md, justifyContent: 'center' }}
        >
          <AppText variant="bodyStrong" tone="accent" maxFontSizeMultiplier={1.4}>Exit</AppText>
        </Pressable>
      </View>
    </View>
  );
}

/** Floating "Add" button, bottom-right in thumb reach, above the tab bar. */
export function AddButton({ onPress, bottomOffset = 96 }: { onPress: () => void; bottomOffset?: number }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel="Add transaction"
      style={({ pressed }) => [
        styles.fab,
        { backgroundColor: colors.accent, bottom: bottomOffset, transform: [{ scale: pressed ? 0.94 : 1 }] },
      ]}
    >
      <Icon name="plus" size={24} color={colors.onAccent} weight="semibold" />
    </Pressable>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View style={[styles.row, { justifyContent: 'space-between', gap: SPACE.md, marginTop: SPACE.xl + SPACE.xs, marginBottom: SPACE.sm, paddingHorizontal: SPACE.xs }]}>
      {/* Wraps instead of pushing the action off screen. */}
      <AppText variant="heading" accessibilityRole="header" style={{ flex: 1 }} maxFontSizeMultiplier={1.6}>
        {title}
      </AppText>
      {action}
    </View>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: string; title: string; body: string; action?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: SPACE.xxl, gap: SPACE.md }}>
      <View style={[styles.emptyIcon, { backgroundColor: `${colors.accent}22` }]}>
        <Icon name={icon} size={30} color={colors.accent} />
      </View>
      <AppText variant="heading" style={{ textAlign: 'center' }}>
        {title}
      </AppText>
      <AppText variant="callout" tone="secondary" style={{ textAlign: 'center', maxWidth: 300 }}>
        {body}
      </AppText>
      {action}
    </View>
  );
}

/** A hairline between rows. `inset` starts it after a leading icon tile, as iOS lists do. */
export function Divider({ inset = 0 }: { inset?: number }) {
  const { colors } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: inset }} />;
}

/** A horizontal bar: `fraction` of the track filled (clamped to 0–1). */
export function Bar({ fraction, color, height = 8, style, onHero }: { fraction: number; color?: string; height?: number; style?: StyleProp<ViewStyle>; /** Drawn on the hero gradient: white on a translucent track. */ onHero?: boolean }) {
  const { colors } = useTheme();
  const pct = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0)) * 100;
  return (
    <View style={[{ height, borderRadius: RADIUS.pill, backgroundColor: onHero ? HERO_TRACK : colors.surfaceSunken, overflow: 'hidden' }, style]}>
      <View style={{ width: `${pct}%`, height: '100%', backgroundColor: onHero ? ON_HERO : (color ?? colors.accent), borderRadius: RADIUS.pill }} />
    </View>
  );
}

/**
 * A labelled amount that opens its drill-down. Always 44 pt tall; the chevron says "tap for the rows".
 */
export function FigureRow({
  label,
  paise,
  kind = 'plain',
  onPress,
  strong,
  caption,
  hidden,
  testID,
}: {
  label: string;
  paise: Paise;
  kind?: MoneyKind;
  onPress?: () => void;
  strong?: boolean;
  caption?: string;
  hidden?: boolean;
  testID?: string;
}) {
  const { colors } = useTheme();
  const large = useLargeText(); // the amount goes under the label rather than squeezing it to "Spe…"
  const amount = <Money paise={paise} kind={paise === 0 && kind !== 'balance' ? 'plain' : kind} variant={strong ? 'bodyStrong' : 'callout'} hidden={hidden} />;
  const body = (
    <>
      <View style={{ flex: 1 }}>
        <AppText variant={strong ? 'bodyStrong' : 'callout'} tone={strong ? 'primary' : 'secondary'} numberOfLines={large ? undefined : 1}>
          {label}
        </AppText>
        {caption ? (
          <AppText variant="caption" tone="secondary" numberOfLines={large ? undefined : 2}>
            {caption}
          </AppText>
        ) : null}
        {large && amount}
      </View>
      {!large && amount}
      {onPress && <Icon name="chevron.right" size={12} color={colors.textTertiary} />}
    </>
  );
  const style = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: SPACE.sm, minHeight: TOUCH };
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${hidden ? 'amount hidden' : spokenAmount(paise)}${caption ? `, ${caption}` : ''}`}
      accessibilityHint="Shows the transactions behind this amount"
      testID={testID}
      style={({ pressed }) => [style, pressed && { opacity: 0.6 }]}
    >
      {body}
    </Pressable>
  );
}

/** Two to four mutually exclusive options in a pill track. */
export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', backgroundColor: colors.surfaceSunken, borderRadius: RADIUS.pill, padding: 3 }} accessibilityRole="tablist">
      {options.map((o) => {
        const sel = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => {
              void Haptics.selectionAsync();
              onChange(o.value);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: sel }}
            accessibilityLabel={o.label}
            testID={`seg-${o.value}`}
            hitSlop={{ top: 4, bottom: 4 }} // 36 pt pill + 3 pt track padding + slop ≥ 44 pt
            style={[{ flex: 1, minHeight: 36, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: sel ? colors.surface : 'transparent' }, sel && styles.thumb]}
          >
            <AppText variant="label" tone={sel ? 'primary' : 'secondary'} maxFontSizeMultiplier={1.5} numberOfLines={1}>
              {o.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** "Done"/"Cancel" style text button for modal headers, 44 pt. */
export function HeaderButton({ title, onPress, testID }: { title: string; onPress: () => void; testID?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title} testID={testID} style={{ minWidth: TOUCH, minHeight: TOUCH, alignItems: 'flex-end', justifyContent: 'center' }}>
      <AppText variant="bodyStrong" tone="accent" maxFontSizeMultiplier={1.6}>
        {title}
      </AppText>
    </Pressable>
  );
}

/**
 * A coloured rounded square with a glyph, as beside the rows of iOS Settings. `tint` picks a system
 * colour; `color` takes any colour (a category's own). `soft` draws a pale tile with a coloured
 * glyph instead of a solid tile with a white one.
 */
export function IconTile({ name, tint, color, size = 32, soft }: { name: string; tint?: TintName | 'accent'; color?: string | null; size?: number; soft?: boolean }) {
  const { colors } = useTheme();
  const base = color ?? (tint && tint !== 'accent' ? TINTS[tint] : colors.accent);
  const solidGlyph = color == null && (tint == null || tint === 'accent') ? colors.onAccent : ON_HERO;
  return (
    <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), borderCurve: 'continuous', backgroundColor: soft ? `${base}24` : base, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={Math.round(size * 0.56)} color={soft ? base : solidGlyph} weight="medium" />
    </View>
  );
}

/**
 * One row of a grouped list (Settings, accounts): icon tile, title, optional caption, optional
 * trailing value, and a chevron when it opens something. Put <Divider inset={ROW_INSET} /> between rows.
 */
export const ROW_INSET = 32 + SPACE.md;
export function ListRow({
  title,
  caption,
  icon,
  tint,
  iconColor,
  value,
  trailing,
  onPress,
  testID,
  accessibilityLabel,
  destructive,
}: {
  title: string;
  caption?: string;
  icon?: string;
  tint?: TintName | 'accent';
  iconColor?: string | null;
  value?: string;
  trailing?: ReactNode;
  onPress?: () => void;
  testID?: string;
  accessibilityLabel?: string;
  destructive?: boolean;
}) {
  const { colors } = useTheme();
  const large = useLargeText();
  const body = (
    <>
      {icon && <IconTile name={icon} tint={tint} color={iconColor} />}
      <View style={{ flex: 1, paddingVertical: SPACE.sm }}>
        <AppText variant="body" tone={destructive ? 'expense' : 'primary'} numberOfLines={large ? undefined : 2}>
          {title}
        </AppText>
        {caption ? (
          <AppText variant="caption" tone="secondary">
            {caption}
          </AppText>
        ) : null}
      </View>
      {value ? (
        <AppText variant="body" tone="secondary" numberOfLines={1} style={{ flexShrink: 1, maxWidth: '45%' }}>
          {value}
        </AppText>
      ) : null}
      {trailing}
      {onPress && <Icon name="chevron.right" size={13} color={colors.textTertiary} weight="semibold" />}
    </>
  );
  const style = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: SPACE.md, minHeight: TOUCH + 4 };
  if (!onPress) return <View style={style}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? [title, value, caption].filter(Boolean).join(', ')}
      testID={testID}
      style={({ pressed }) => [style, pressed && { opacity: 0.55 }]}
    >
      {body}
    </Pressable>
  );
}

/**
 * A headline figure in a tile (Home's income and spending): a soft icon, the label and the amount.
 * Opens its drill-down; VoiceOver reads it like a FigureRow ("Expenses, 200 rupees").
 */
export function StatTile({
  label,
  paise,
  kind,
  icon,
  onPress,
  hidden,
  testID,
}: {
  label: string;
  paise: Paise;
  kind: 'income' | 'expense';
  icon: string;
  onPress: () => void;
  hidden?: boolean;
  testID?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${hidden ? 'amount hidden' : spokenAmount(paise)}`}
      accessibilityHint="Shows the transactions behind this amount"
      testID={testID}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: TOUCH,
        gap: SPACE.sm,
        padding: SPACE.lg,
        borderRadius: RADIUS.lg,
        borderCurve: 'continuous',
        backgroundColor: colors.surface,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={[styles.row, { gap: SPACE.sm }]}>
        <IconTile name={icon} color={kind === 'income' ? colors.income : colors.expense} soft size={28} />
        <AppText variant="label" tone="secondary" style={{ flex: 1 }} numberOfLines={1}>
          {label}
        </AppText>
        <Icon name="chevron.right" size={11} color={colors.textTertiary} weight="semibold" />
      </View>
      <Money paise={paise} kind={paise === 0 ? 'plain' : kind} variant="heading" hidden={hidden} />
    </Pressable>
  );
}

export function usePalette(): Palette {
  return useTheme().colors;
}

const styles = StyleSheet.create({
  tabular: { fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', alignItems: 'center' },
  thumb: {
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  button: {
    minHeight: 52,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.xl,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.md,
    borderCurve: 'continuous',
    paddingHorizontal: SPACE.md,
    borderWidth: 1.5,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: TOUCH - 8,
    paddingHorizontal: SPACE.md,
    borderRadius: RADIUS.pill,
  },
  fab: {
    position: 'absolute',
    right: PAGE,
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    // Neutral, not an accent glow: the button stands out by its colour, the shadow only lifts it.
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  emptyIcon: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
});
