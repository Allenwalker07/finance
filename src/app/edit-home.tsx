/** Edit Home: show, hide and reorder the widgets below the hero card. */
import { router } from 'expo-router';
import { Pressable, Switch, View } from 'react-native';

import { AppText, Card, Divider, HeaderButton, Icon, Screen } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { SPACE, TOUCH } from '../design/tokens';
import { homeWidgets, setHomeWidgets, WIDGET_LABEL, type WidgetPref } from '../services/homeQueries';
import { getCtx, useLiveQuery } from '../state/appDb';

export default function EditHome() {
  const { colors } = useTheme();
  const prefs = useLiveQuery((db) => homeWidgets(db));
  const save = (next: WidgetPref[]) => setHomeWidgets(getCtx().db, next);
  const move = (i: number, dir: -1 | 1) => {
    const next = [...prefs];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    save(next);
  };

  return (
    <Screen modal title="Edit Home" subtitle="The balance card always stays at the top." headerRight={<HeaderButton title="Done" onPress={() => router.back()} />}>
      <Card style={{ paddingVertical: SPACE.xs }}>
        {prefs.map((w, i) => (
          <View key={w.id}>
            {i > 0 && <Divider />}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: TOUCH + 8 }}>
              <Switch
                value={w.visible}
                onValueChange={(visible) => save(prefs.map((p) => (p.id === w.id ? { ...p, visible } : p)))}
                trackColor={{ true: colors.accent }}
                accessibilityLabel={`Show ${WIDGET_LABEL[w.id]}`}
                testID={`widget-${w.id}`}
              />
              <AppText variant="body" tone={w.visible ? 'primary' : 'secondary'} style={{ flex: 1 }}>
                {WIDGET_LABEL[w.id]}
              </AppText>
              {(
                [
                  [-1, 'chevron.up', 'Move up'],
                  [1, 'chevron.down', 'Move down'],
                ] as const
              ).map(([dir, icon, label]) => {
                const disabled = i + dir < 0 || i + dir >= prefs.length;
                return (
                  <Pressable
                    key={icon}
                    disabled={disabled}
                    onPress={() => move(i, dir)}
                    accessibilityRole="button"
                    accessibilityLabel={`${label}: ${WIDGET_LABEL[w.id]}`}
                    accessibilityState={{ disabled }}
                    style={{ width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.3 : 1 }}
                  >
                    <Icon name={icon} size={16} color={colors.textSecondary} />
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
