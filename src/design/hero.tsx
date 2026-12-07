/**
 * The accent gradient and the things drawn on it: the hero card (Home's balance), the avatar and
 * the large app-style tile on Welcome and the lock screen. The gradient's two stops come from the
 * chosen accent (tokens `ACCENTS[..].hero`) and always carry white text, in every theme.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import { useReducedMotion } from './a11y';
import { AppText, Icon } from './components';
import { useTheme } from './ThemeProvider';
import { HERO_TRACK, ON_HERO, RADIUS, SPACE } from './tokens';

/** Fills its parent with the accent gradient plus two soft highlights, so it reads as lit, not flat. */
export function GradientFill() {
  const { colors } = useTheme();
  const [from, to] = colors.hero;
  // Sized from layout, not "100%": an SVG sized in percent keeps its first height when the card
  // grows (e.g. when Safe to spend appears), leaving a band of flat colour at the bottom.
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    setSize((old) => (old && old.w === w && old.h === h ? old : { w, h }));
  };
  if (!size) return <View style={StyleSheet.absoluteFill} pointerEvents="none" onLayout={onLayout} />;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onLayout={onLayout}>
      <Svg width={size.w} height={size.h}>
        <Defs>
          <LinearGradient id="base" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={from} />
            <Stop offset="1" stopColor={to} />
          </LinearGradient>
          {/* Kept faint (≤ 10% white at the centre): the text contrast is tested on the stops themselves. */}
          <RadialGradient id="glow" cx="0.9" cy="0" r="0.9">
            <Stop offset="0" stopColor={ON_HERO} stopOpacity={0.1} />
            <Stop offset="1" stopColor={ON_HERO} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="shade" cx="0" cy="1" r="0.9">
            <Stop offset="0" stopColor={to} stopOpacity={0.55} />
            <Stop offset="1" stopColor={to} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#base)" />
        <Rect width="100%" height="100%" fill="url(#shade)" />
        <Rect width="100%" height="100%" fill="url(#glow)" />
      </Svg>
    </View>
  );
}

/** A soft, neutral shadow (light mode only): depth without a coloured glow. */
const HERO_SHADOW = { shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } };

/** A card on the accent gradient. Everything inside uses the `onHero` tones. */
export function HeroCard({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors, isDark } = useTheme();
  return (
    // The shadow sits on an outer view: the inner one clips the gradient to the rounded corners.
    <View style={isDark ? undefined : HERO_SHADOW}>
      <View style={[{ borderRadius: RADIUS.xl, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: colors.hero[0], padding: SPACE.xl - SPACE.xs }, style]}>
        <GradientFill />
        {children}
      </View>
    </View>
  );
}

/** The user's initial on the accent gradient (a person glyph when no name is set). Decorative. */
export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const { colors } = useTheme();
  const initial = Array.from(name.trim())[0]?.toUpperCase();
  return (
    <View
      style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', backgroundColor: colors.hero[0], alignItems: 'center', justifyContent: 'center' }}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <GradientFill />
      {initial ? (
        <AppText variant={size >= 56 ? 'title' : 'heading'} tone="onHero" maxFontSizeMultiplier={1}>
          {initial}
        </AppText>
      ) : (
        <Icon name="person.fill" size={Math.round(size * 0.5)} color={ON_HERO} />
      )}
    </View>
  );
}

/** A large app-icon-style tile on the gradient (Welcome, the lock screen). Decorative. */
export function HeroTile({ icon, size = 88 }: { icon: string; size?: number }) {
  const { colors, isDark } = useTheme();
  return (
    <View style={isDark ? undefined : HERO_SHADOW}>
      <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.26), borderCurve: 'continuous', overflow: 'hidden', backgroundColor: colors.hero[0], alignItems: 'center', justifyContent: 'center' }}>
        <GradientFill />
        <Icon name={icon} size={Math.round(size * 0.5)} color={ON_HERO} weight="semibold" />
      </View>
    </View>
  );
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** The inner ring is the same white, dimmed, so the two read as a pair; its legend dot uses the same value. */
export const HERO_RING_INNER_OPACITY = 0.55;

function RingArc({ size, radius, stroke, fraction, opacity = 1, delay = 0 }: { size: number; radius: number; stroke: number; fraction: number; opacity?: number; delay?: number }) {
  const reduced = useReducedMotion();
  const target = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  const [value] = useState(() => new Animated.Value(reduced ? target : 0));
  useEffect(() => {
    if (reduced) {
      value.setValue(target);
      return;
    }
    const anim = Animated.timing(value, { toValue: target, duration: 900, delay, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    anim.start();
    return () => anim.stop();
  }, [target, reduced, delay, value]);
  const length = 2 * Math.PI * radius;
  return (
    <>
      <Circle cx={size / 2} cy={size / 2} r={radius} stroke={HERO_TRACK} strokeWidth={stroke} fill="none" />
      {target > 0 && (
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={ON_HERO}
          strokeOpacity={opacity}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${length} ${length}`}
          strokeDashoffset={value.interpolate({ inputRange: [0, 1], outputRange: [length, 0] })}
          // Start at 12 o'clock and run clockwise.
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
    </>
  );
}

/**
 * Activity-style rings on the gradient: the outer ring is the main fraction (budget used, or the
 * month when there is no budget), the optional inner ring a second one (the month gone). They draw
 * in once. Decorative: the words beside them, and the parent's label, carry the figures.
 */
export function HeroRings({ outer, inner, center, size = 92 }: { outer: number; inner?: number; center: string; size?: number }) {
  const stroke = Math.round(size * 0.1);
  const outerR = (size - stroke) / 2;
  const innerR = outerR - stroke - 3;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <RingArc size={size} radius={outerR} stroke={stroke} fraction={outer} />
        {inner !== undefined && <RingArc size={size} radius={innerR} stroke={stroke} fraction={inner} opacity={HERO_RING_INNER_OPACITY} delay={150} />}
      </Svg>
      <View style={{ width: (inner !== undefined ? innerR : outerR) * 2 - stroke - SPACE.sm }}>
        <AppText variant="bodyStrong" tone="onHero" tabular numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1} style={{ textAlign: 'center' }}>
          {center}
        </AppText>
      </View>
    </View>
  );
}
