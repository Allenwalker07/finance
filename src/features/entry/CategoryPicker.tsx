import { useState } from 'react';
import { Modal, Pressable, ScrollView, TextInput, View } from 'react-native';

import { AppText, Icon, IconTile } from '../../design/components';
import { useReducedMotion } from '../../design/a11y';
import { useTheme } from '../../design/ThemeProvider';
import { RADIUS, SPACE, TOUCH, TYPE } from '../../design/tokens';
import { listCategoryTree, type CategoryRow } from '../../services/categoryService';
import { useLiveQuery } from '../../state/appDb';

/** Full category list (two levels) with a filter box; picking closes the sheet. */
export function CategoryPicker({
  visible,
  kind,
  selectedId,
  onPick,
  onClose,
}: {
  visible: boolean;
  kind: 'expense' | 'income';
  selectedId: string | null;
  onPick: (c: CategoryRow) => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const reduceMotion = useReducedMotion();
  const tree = useLiveQuery((db) => listCategoryTree(db, kind), [kind]);
  const [q, setQ] = useState('');
  const match = (name: string) => name.toLowerCase().includes(q.trim().toLowerCase());

  return (
    <Modal visible={visible} animationType={reduceMotion ? 'fade' : 'slide'} presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: SPACE.lg, gap: SPACE.md }}>
          <AppText variant="heading" style={{ flex: 1 }} accessibilityRole="header">
            {kind === 'expense' ? 'Expense category' : 'Income category'}
          </AppText>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={{ minWidth: TOUCH, minHeight: TOUCH, alignItems: 'flex-end', justifyContent: 'center' }}>
            <AppText variant="bodyStrong" tone="accent">Close</AppText>
          </Pressable>
        </View>
        <View style={{ marginHorizontal: SPACE.lg, marginBottom: SPACE.md, backgroundColor: colors.surfaceSunken, borderRadius: RADIUS.md, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.md }}>
          <Icon name="magnifyingglass" size={16} color={colors.textSecondary} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Search categories"
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel="Search categories"
            autoCorrect={false}
            style={[TYPE.body, { flex: 1, minHeight: TOUCH, marginLeft: SPACE.sm, color: colors.text }]}
          />
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.lg, paddingBottom: SPACE.xxl * 2, gap: SPACE.lg }} keyboardShouldPersistTaps="handled">
          {tree
            .filter((p) => !q || match(p.name) || p.children.some((c) => match(c.name)))
            .map((p) => {
              const children = q && !match(p.name) ? p.children.filter((c) => match(c.name)) : p.children;
              return (
                <View key={p.id} style={{ gap: SPACE.sm }}>
                  <Pressable
                    onPress={() => onPick(p)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: selectedId === p.id }}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: TOUCH }}
                  >
                    <IconTile name={p.icon ?? 'circle'} color={p.color} tint="gray" size={36} />
                    <AppText variant="bodyStrong" style={{ flex: 1 }}>
                      {p.name}
                    </AppText>
                    {selectedId === p.id && <Icon name="checkmark" size={18} color={colors.accent} />}
                  </Pressable>
                  {children.length > 0 && (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm, paddingLeft: 48 }}>
                      {children.map((c) => {
                        const sel = selectedId === c.id;
                        return (
                          <Pressable
                            key={c.id}
                            onPress={() => onPick(c)}
                            accessibilityRole="button"
                            accessibilityLabel={`${p.name}, ${c.name}`}
                            accessibilityState={{ selected: sel }}
                            hitSlop={{ top: 4, bottom: 4 }}
                            style={{ paddingHorizontal: SPACE.md, minHeight: 36, justifyContent: 'center', borderRadius: RADIUS.pill, backgroundColor: sel ? colors.accent : colors.surfaceSunken }}
                          >
                            <AppText variant="label" style={{ color: sel ? colors.onAccent : colors.text }}>
                              {c.name}
                            </AppText>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                </View>
              );
            })}
        </ScrollView>
      </View>
    </Modal>
  );
}
