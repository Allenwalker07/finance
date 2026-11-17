/**
 * Design tokens. Every screen is built from these; no raw colours in components.
 * The look follows iOS: grouped backgrounds, the system typeface (SF Pro, with SF Rounded for
 * titles and big figures), continuous corners and system-style accents, each deepened or
 * lightened until it passes WCAG AA. Contrast is enforced by tests/design/contrast.test.ts.
 */

export type SchemeName = 'light' | 'dark' | 'amoled';

export interface Palette {
  bg: string;
  surface: string;
  surfaceSunken: string;
  border: string;
  text: string;
  textSecondary: string;
  /** Large/bold text and decorative metadata only (≥ 3:1). */
  textTertiary: string;
  income: string;
  expense: string;
  warning: string;
  danger: string;
  overlay: string;
}

export const PALETTES: Record<SchemeName, Palette> = {
  light: {
    bg: '#F2F2F7',
    surface: '#FFFFFF',
    surfaceSunken: '#E9E9EF',
    border: '#D9D9DF',
    text: '#0B0B0F',
    textSecondary: '#66666E',
    textTertiary: '#848488',
    income: '#1F7835',
    expense: '#D40015',
    warning: '#A45000',
    danger: '#D40015',
    overlay: 'rgba(0,0,0,0.4)',
  },
  dark: {
    bg: '#0E0E12',
    surface: '#1C1C21',
    surfaceSunken: '#2A2A31',
    border: '#3A3A42',
    text: '#FFFFFF',
    textSecondary: '#A6A6AF',
    textTertiary: '#7C7C84',
    income: '#30D158',
    expense: '#FF6159',
    warning: '#FF9F0A',
    danger: '#FF6159',
    overlay: 'rgba(0,0,0,0.6)',
  },
  amoled: {
    bg: '#000000',
    surface: '#141417',
    surfaceSunken: '#222227',
    border: '#333338',
    text: '#FFFFFF',
    textSecondary: '#A6A6AF',
    textTertiary: '#7C7C84',
    income: '#30D158',
    expense: '#FF6159',
    warning: '#FF9F0A',
    danger: '#FF6159',
    overlay: 'rgba(0,0,0,0.7)',
  },
};

export type AccentName = 'teal' | 'blue' | 'indigo' | 'plum' | 'pink' | 'amber' | 'forest' | 'slate';

/**
 * Each accent has a light-scheme and dark-scheme value, the text colour used on top of each, and
 * the two stops of its hero gradient (the balance card, the avatar), which always carries white text.
 */
export const ACCENTS: Record<AccentName, { label: string; light: string; dark: string; onLight: string; onDark: string; hero: readonly [string, string] }> = {
  teal: { label: 'Teal', light: '#0B7A76', dark: '#3FD0C9', onLight: '#FFFFFF', onDark: '#031A19', hero: ['#0A726E', '#0A4F6B'] },
  blue: { label: 'Blue', light: '#0069DB', dark: '#0A84FF', onLight: '#FFFFFF', onDark: '#00060F', hero: ['#0A60C8', '#3A36B0'] },
  indigo: { label: 'Indigo', light: '#5856D6', dark: '#7977F1', onLight: '#FFFFFF', onDark: '#05050F', hero: ['#5250CC', '#7A35AE'] },
  plum: { label: 'Purple', light: '#9948C2', dark: '#BF5AF2', onLight: '#FFFFFF', onDark: '#0C0412', hero: ['#8A3FB2', '#A82A66'] },
  pink: { label: 'Pink', light: '#CE2445', dark: '#FF4F79', onLight: '#FFFFFF', onDark: '#14030A', hero: ['#BE1F40', '#99307A'] },
  amber: { label: 'Orange', light: '#AC5600', dark: '#FF9F0A', onLight: '#FFFFFF', onDark: '#1A0F00', hero: ['#A85200', '#A8322A'] },
  forest: { label: 'Green', light: '#1E7D34', dark: '#30D158', onLight: '#FFFFFF', onDark: '#03150A', hero: ['#1B7330', '#0B5F63'] },
  slate: { label: 'Graphite', light: '#666D7A', dark: '#A7ADBA', onLight: '#FFFFFF', onDark: '#0C0E12', hero: ['#59606D', '#2E3442'] },
};

/** Text on the hero gradient. The muted colour is white at 88%, still ≥ 4.5:1 on every stop. */
export const ON_HERO = '#FFFFFF';
export const ON_HERO_MUTED_ALPHA = 0.88;
export const ON_HERO_MUTED = `rgba(255,255,255,${ON_HERO_MUTED_ALPHA})`;
/** Tracks, rules and inner panels drawn on the hero gradient. */
export const HERO_TRACK = 'rgba(255,255,255,0.26)';
export const HERO_PANEL = 'rgba(255,255,255,0.16)';

/**
 * The system typeface: SF Pro for text, SF Rounded for titles and big figures. No font files are
 * bundled, so there is nothing to load at start-up. `ROUNDED` is React Native's name for the
 * system rounded design.
 */
const ROUNDED = 'ui-rounded';

export const TYPE = {
  hero: { fontFamily: ROUNDED, fontWeight: '700', fontSize: 44, lineHeight: 50, letterSpacing: -0.6 },
  title: { fontFamily: ROUNDED, fontWeight: '700', fontSize: 32, lineHeight: 38, letterSpacing: -0.3 },
  heading: { fontFamily: ROUNDED, fontWeight: '600', fontSize: 20, lineHeight: 25, letterSpacing: -0.2 },
  /** Calculator keys. */
  keypad: { fontFamily: ROUNDED, fontWeight: '500', fontSize: 26, lineHeight: 32 },
  body: { fontWeight: '400', fontSize: 17, lineHeight: 22, letterSpacing: -0.2 },
  bodyStrong: { fontWeight: '600', fontSize: 17, lineHeight: 22, letterSpacing: -0.2 },
  callout: { fontWeight: '400', fontSize: 15, lineHeight: 20, letterSpacing: -0.1 },
  label: { fontWeight: '500', fontSize: 15, lineHeight: 20, letterSpacing: -0.1 },
  caption: { fontWeight: '400', fontSize: 13, lineHeight: 17 },
  /** The small capitalised line above a title ("MONDAY 16 NOVEMBER"). */
  eyebrow: { fontWeight: '600', fontSize: 13, lineHeight: 17, letterSpacing: 0.3 },
} as const;
export type TypeVariant = keyof typeof TYPE;

/**
 * Chart slices, largest first: coral, orange, sand, yellow, lime, green, aqua, sky, lavender, pink.
 * Light enough to read on both themes; text is never drawn in these colours.
 */
export const CHART_COLORS = ['#EE7468', '#F09A5E', '#F5CB5C', '#F2DD4C', '#C3DD5C', '#85CF78', '#80DCD4', '#7FB2DE', '#A68AD9', '#DE7FC4'] as const;

/**
 * Icon tiles (the coloured rounded squares beside a row, as in iOS Settings). Decorative: the
 * glyph on top is white and the row's words carry the meaning, so these aren't held to text contrast.
 */
export const TINTS = {
  blue: '#0A7AFF',
  green: '#30B650',
  orange: '#F58A07',
  red: '#F0453A',
  purple: '#A550DC',
  pink: '#F23D68',
  teal: '#27A9BD',
  indigo: '#5B59D9',
  yellow: '#E5B000',
  gray: '#8A8A91',
} as const;
export type TintName = keyof typeof TINTS;

export const SPACE = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
/** Page side margin. */
export const PAGE = 20;
export const RADIUS = { sm: 10, md: 14, lg: 22, xl: 28, pill: 999 } as const;
/** Minimum touch target (Apple HIG 44 pt). */
export const TOUCH = 44;

export interface Theme {
  scheme: SchemeName;
  isDark: boolean;
  colors: Palette & { accent: string; onAccent: string; hero: readonly [string, string] };
  accentName: AccentName;
}

export function makeTheme(scheme: SchemeName, accentName: AccentName): Theme {
  const p = PALETTES[scheme];
  const a = ACCENTS[accentName];
  const isDark = scheme !== 'light';
  return {
    scheme,
    isDark,
    accentName,
    colors: { ...p, accent: isDark ? a.dark : a.light, onAccent: isDark ? a.onDark : a.onLight, hero: a.hero },
  };
}

// ---------------------------------------------------------------------------
// WCAG contrast helpers (used by tests and available for runtime checks)
// ---------------------------------------------------------------------------

function channel(c: number) {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
export function luminance(hex: string): number {
  const n = parseInt(hex.replace('#', ''), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `fg` at `alpha` over `bg`, as one opaque colour (for checking the contrast of translucent text). */
export function blend(fg: string, bg: string, alpha: number): string {
  const f = parseInt(fg.replace('#', ''), 16);
  const b = parseInt(bg.replace('#', ''), 16);
  const mix = (shift: number) => Math.round(((f >> shift) & 255) * alpha + ((b >> shift) & 255) * (1 - alpha));
  return `#${[16, 8, 0].map((sh) => mix(sh).toString(16).padStart(2, '0')).join('')}`;
}
