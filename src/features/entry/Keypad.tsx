import * as Haptics from 'expo-haptics';
import { Pressable, View } from 'react-native';

import { AppText, Icon } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { RADIUS, SPACE } from '../../design/tokens';
import type { KeypadKey } from './keypadLogic';

const ROWS: KeypadKey[][] = [
  ['7', '8', '9', '÷'],
  ['4', '5', '6', '×'],
  ['1', '2', '3', '−'],
  ['.', '0', 'back', '+'],
];

const SPOKEN: Partial<Record<KeypadKey, string>> = { '÷': 'divide', '×': 'multiply', '−': 'minus', '+': 'plus', '.': 'decimal point', back: 'delete' };
/** Test IDs use words: Maestro matches IDs as regular expressions, where + and . are special. */
const TEST_ID: Partial<Record<KeypadKey, string>> = { '÷': 'divide', '×': 'times', '−': 'minus', '+': 'plus', '.': 'dot' };

export function Keypad({ onKey }: { onKey: (k: KeypadKey) => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: SPACE.sm }}>
      {ROWS.map((row, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: SPACE.sm }}>
          {row.map((k) => {
            const isOp = ['÷', '×', '−', '+'].includes(k);
            return (
              <Pressable
                key={k}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onKey(k);
                }}
                onLongPress={k === 'back' ? () => onKey('clear') : undefined}
                accessibilityRole="keyboardkey"
                accessibilityLabel={SPOKEN[k] ?? k}
                accessibilityHint={k === 'back' ? 'Long press to clear' : undefined}
                testID={`key-${TEST_ID[k] ?? k}`}
                style={({ pressed }) => ({
                  flex: 1,
                  height: 52,
                  borderRadius: RADIUS.lg,
                  borderCurve: 'continuous',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: pressed ? colors.border : isOp ? `${colors.accent}22` : colors.surface,
                })}
              >
                {k === 'back' ? (
                  <Icon name="delete.left" size={22} color={colors.text} />
                ) : (
                  <AppText variant="keypad" tone={isOp ? 'accent' : 'primary'} maxFontSizeMultiplier={1.4}>
                    {k}
                  </AppText>
                )}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}
