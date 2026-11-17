/** Split a bill: who shared it, who paid, equally or by amounts. Shows exactly who owes what before saving. */
import { useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';

import { AppText, Button, Card, Chip, Icon, Money, Segmented, TextField } from '../../design/components';
import { useReducedMotion } from '../../design/a11y';
import { useTheme } from '../../design/ThemeProvider';
import { SPACE, TOUCH } from '../../design/tokens';
import { formatINR, type Paise } from '../../domain/money';
import { ValidationError } from '../../services/context';
import { ensurePerson, listPeople } from '../../services/peopleService';
import { getCtx, useLiveQuery } from '../../state/appDb';
import { planFor, type SplitState } from './splitForm';

export function SplitSheet({
  visible,
  total,
  value,
  onDone,
  onRemove,
  onClose,
}: {
  visible: boolean;
  total: Paise | null;
  value: SplitState;
  onDone: (s: SplitState) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const reduceMotion = useReducedMotion();
  const people = useLiveQuery((db) => listPeople(db));
  const [s, setS] = useState<SplitState>(value);
  const [newName, setNewName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? '…';
  const result = planFor(total, s);

  const toggle = (id: string) =>
    setS((x) => {
      const has = x.people.includes(id);
      return { ...x, people: has ? x.people.filter((p) => p !== id) : [...x.people, id], payer: has && x.payer === id ? 'me' : x.payer };
    });

  const addPerson = () => {
    try {
      const id = ensurePerson(getCtx(), newName);
      setS((x) => (x.people.includes(id) ? x : { ...x, people: [...x.people, id] }));
      setNewName('');
      setNameError(null);
    } catch (e) {
      setNameError(e instanceof ValidationError ? e.errors.join(' ') : String(e));
    }
  };

  return (
    <Modal visible={visible} animationType={reduceMotion ? 'fade' : 'slide'} presentationStyle="pageSheet" onRequestClose={onClose} onShow={() => setS(value)}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: SPACE.lg, gap: SPACE.md }}>
          <AppText variant="heading" style={{ flex: 1 }} accessibilityRole="header">
            {total ? `Split ${formatINR(total)}` : 'Split'}
          </AppText>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={{ minWidth: TOUCH, minHeight: TOUCH, alignItems: 'flex-end', justifyContent: 'center' }}>
            <AppText variant="bodyStrong" tone="accent">Close</AppText>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: SPACE.lg, paddingBottom: SPACE.xxl * 2, gap: SPACE.lg }} keyboardShouldPersistTaps="handled">
          <View style={{ gap: SPACE.sm }}>
            <AppText variant="label" tone="secondary">WHO SHARED IT WITH YOU?</AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
              {people.map((p) => (
                <Chip key={p.id} label={p.name} icon="person" selected={s.people.includes(p.id)} onPress={() => toggle(p.id)} />
              ))}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.sm }}>
              <TextField
                label="Someone new"
                placeholder="Name"
                value={newName}
                onChangeText={(t) => {
                  setNewName(t);
                  setNameError(null);
                }}
                onSubmitEditing={addPerson}
                autoCapitalize="words"
                error={nameError}
                testID="split-new-person"
                style={{ flex: 1 }}
              />
              <Button title="Add" variant="secondary" onPress={addPerson} disabled={!newName.trim()} style={{ marginTop: 22 }} />
            </View>
          </View>

          {s.people.length > 0 && (
            <>
              <View style={{ gap: SPACE.sm }}>
                <AppText variant="label" tone="secondary">WHO PAID?</AppText>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
                  <Chip label="I paid" selected={s.payer === 'me'} onPress={() => setS((x) => ({ ...x, payer: 'me' }))} />
                  {s.people.map((id) => (
                    <Chip key={id} label={`${name(id)} paid`} selected={s.payer === id} onPress={() => setS((x) => ({ ...x, payer: id }))} />
                  ))}
                </View>
              </View>

              <Segmented
                options={[
                  { value: 'equal', label: 'Equally' },
                  { value: 'custom', label: s.payer === 'me' ? 'By amounts' : 'My share' },
                ]}
                value={s.mode}
                onChange={(mode) => setS((x) => ({ ...x, mode }))}
              />

              {s.mode === 'custom' && (
                <Card style={{ gap: SPACE.md }}>
                  <TextField label="My share" prefix="₹" keyboardType="numbers-and-punctuation" value={s.myShare} onChangeText={(myShare) => setS((x) => ({ ...x, myShare }))} testID="split-my-share" />
                  {s.payer === 'me' &&
                    s.people.map((id) => (
                      <TextField
                        key={id}
                        label={`${name(id)}’s part`}
                        prefix="₹"
                        keyboardType="numbers-and-punctuation"
                        value={s.parts[id] ?? ''}
                        onChangeText={(t) => setS((x) => ({ ...x, parts: { ...x.parts, [id]: t } }))}
                        testID={`split-part-${name(id)}`}
                      />
                    ))}
                </Card>
              )}

              <Card style={{ gap: SPACE.sm }}>
                {result.ok ? (
                  <>
                    <Line label="Your share (your expense)" paise={result.plan.shareAmount} />
                    {result.plan.lines.map((l) => (
                      <Line key={l.personId} label={l.direction === 'owed_to_me' ? `${name(l.personId)} owes you` : `You owe ${name(l.personId)}`} paise={l.amount} />
                    ))}
                    {!result.plan.iPaid && (
                      <AppText variant="caption" tone="secondary">No money leaves your accounts now.</AppText>
                    )}
                  </>
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
                    <Icon name="info.circle" size={16} color={colors.warning} />
                    <AppText variant="callout" tone="warning" style={{ flex: 1 }}>{result.error}</AppText>
                  </View>
                )}
              </Card>
            </>
          )}

          <Button title="Use this split" onPress={() => onDone(s)} disabled={!result.ok} />
          {value.people.length > 0 && <Button title="Remove the split" variant="ghost" onPress={onRemove} />}
        </ScrollView>
      </View>
    </Modal>
  );
}

function Line({ label, paise }: { label: string; paise: Paise }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
      <AppText variant="callout">{label}</AppText>
      <Money paise={paise} variant="bodyStrong" />
    </View>
  );
}
