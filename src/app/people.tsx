/** People & money owed: who owes you, whom you owe, and everyone you split with. */
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AppText, Button, Card, Divider, EmptyState, HeaderButton, Icon, Money, Screen, SectionHeader, TextField } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { SPACE, TOUCH } from '../design/tokens';
import { balanceText } from '../features/people/format';
import { ValidationError } from '../services/context';
import { ensurePerson, listPeople, owedTotals } from '../services/peopleService';
import { getCtx, useLiveQuery } from '../state/appDb';

export default function People() {
  const { colors } = useTheme();
  const data = useLiveQuery((db) => ({ people: listPeople(db), totals: owedTotals(db) }));
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    try {
      const id = ensurePerson(getCtx(), name);
      setName('');
      router.push({ pathname: '/person/[id]', params: { id } });
    } catch (e) {
      setError(e instanceof ValidationError ? e.errors.join(' ') : String(e));
    }
  };

  return (
    <Screen modal title="People" subtitle="Lending, borrowing and split bills" headerRight={<HeaderButton title="Done" onPress={() => router.back()} />}>
      <Card style={{ flexDirection: 'row', gap: SPACE.lg }}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="caption" tone="secondary">Owed to you</AppText>
          <Money paise={data.totals.owedToMe} variant="heading" />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="caption" tone="secondary">You owe</AppText>
          <Money paise={data.totals.iOwe} variant="heading" />
        </View>
      </Card>

      {data.people.length === 0 ? (
        <EmptyState icon="person.2" title="No one here yet" body="Add friends you lend to, borrow from or split bills with." />
      ) : (
        <>
          {data.totals.people === 0 && (
            <AppText variant="callout" tone="secondary" style={{ marginTop: SPACE.lg, textAlign: 'center' }}>No one owes anything 🎉</AppText>
          )}
          <SectionHeader title="Everyone" />
          <Card style={{ paddingVertical: SPACE.xs }}>
            {data.people.map((p, i) => (
              <View key={p.id}>
                {i > 0 && <Divider />}
                <Pressable
                  onPress={() => router.push({ pathname: '/person/[id]', params: { id: p.id } })}
                  accessibilityRole="button"
                  accessibilityLabel={`${p.name}, ${balanceText(p.balance)}`}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: TOUCH + 8 }}
                >
                  <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: `${colors.accent}22`, alignItems: 'center', justifyContent: 'center' }}>
                    <AppText variant="bodyStrong" tone="accent">{p.name.slice(0, 1).toUpperCase()}</AppText>
                  </View>
                  <AppText variant="body" style={{ flex: 1 }} numberOfLines={1}>{p.name}</AppText>
                  <AppText variant="callout" tone={p.balance > 0 ? 'income' : p.balance < 0 ? 'warning' : 'secondary'} tabular>
                    {balanceText(p.balance)}
                  </AppText>
                  <Icon name="chevron.right" size={12} color={colors.textTertiary} />
                </Pressable>
              </View>
            ))}
          </Card>
        </>
      )}

      <SectionHeader title="Add someone" />
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.sm }}>
        <TextField
          label="Name"
          placeholder="e.g. Rahul"
          value={name}
          onChangeText={(t) => {
            setName(t);
            setError(null);
          }}
          onSubmitEditing={add}
          autoCapitalize="words"
          error={error}
          testID="person-name"
          style={{ flex: 1 }}
        />
        <Button title="Add" variant="secondary" onPress={add} disabled={!name.trim()} style={{ marginTop: 22 }} />
      </View>
    </Screen>
  );
}
