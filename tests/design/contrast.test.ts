import { ACCENTS, blend, contrast, makeTheme, ON_HERO, ON_HERO_MUTED_ALPHA, PALETTES, type AccentName, type SchemeName } from '../../src/design/tokens';

const schemes = Object.keys(PALETTES) as SchemeName[];
const accents = Object.keys(ACCENTS) as AccentName[];

describe('colour contrast (WCAG AA)', () => {
  it.each(schemes)('%s: body and amount colours ≥ 4.5:1 on background and surfaces', (scheme) => {
    const p = PALETTES[scheme];
    for (const bg of [p.bg, p.surface, p.surfaceSunken]) {
      for (const fg of [p.text, p.textSecondary, p.income, p.expense, p.warning, p.danger]) {
        expect({ fg, bg, ratio: contrast(fg, bg) >= 4.5 }).toEqual({ fg, bg, ratio: true });
      }
      expect(contrast(p.textTertiary, bg)).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(schemes.flatMap((s) => accents.map((a) => [s, a] as const)))('%s + %s accent: readable as text and as a button', (scheme, accent) => {
    const t = makeTheme(scheme, accent);
    expect(contrast(t.colors.accent, t.colors.bg)).toBeGreaterThanOrEqual(4.5); // accent text/links
    expect(contrast(t.colors.accent, t.colors.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.colors.onAccent, t.colors.accent)).toBeGreaterThanOrEqual(4.5); // button label
  });

  it.each(accents)('%s hero gradient: white and muted-white text readable on both stops', (accent) => {
    for (const stop of ACCENTS[accent].hero) {
      expect({ stop, ok: contrast(ON_HERO, stop) >= 4.5 }).toEqual({ stop, ok: true });
      expect({ stop, muted: contrast(blend(ON_HERO, stop, ON_HERO_MUTED_ALPHA), stop) >= 4.5 }).toEqual({ stop, muted: true });
    }
  });
});
