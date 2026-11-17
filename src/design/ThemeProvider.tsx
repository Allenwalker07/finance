import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { Appearance, useColorScheme } from 'react-native';

import { getSetting } from '../services/setupService';
import { useLiveQuery } from '../state/appDb';
import { ACCENTS, makeTheme, type AccentName, type Theme } from './tokens';

export type ThemePreference = 'system' | 'light' | 'dark' | 'amoled';

const ThemeContext = createContext<Theme>(makeTheme('light', 'teal'));

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const pref = useLiveQuery((db) => getSetting<ThemePreference>(db, 'theme', 'system'));
  const accentSetting = useLiveQuery((db) => getSetting<string>(db, 'accent', 'teal'));
  const accent: AccentName = accentSetting in ACCENTS ? (accentSetting as AccentName) : 'teal';
  const theme = useMemo(() => {
    const scheme = pref === 'system' ? (system === 'dark' ? 'dark' : 'light') : pref;
    return makeTheme(scheme, accent);
  }, [pref, system, accent]);
  // The parts iOS draws itself (the tab bar, alerts, the date picker, the keyboard) follow the app's
  // theme rather than the phone's when Light, Dark or Black is chosen.
  useEffect(() => {
    Appearance.setColorScheme(pref === 'system' ? 'unspecified' : pref === 'light' ? 'light' : 'dark');
  }, [pref]);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}
