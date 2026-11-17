/** Settings › Safe to spend: choose the accounts you actually spend from (leave savings out). */
import { Switch, View } from 'react-native';

import { AppText, Card, Divider } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { SPACE, TOUCH } from '../../design/tokens';
import { listAccounts } from '../../services/accountService';
import { setSpendingAccounts, spendingAccountIds } from '../../services/spendingService';
import { getCtx, useLiveQuery } from '../../state/appDb';

export function SpendingAccountsCard() {
  const { colors } = useTheme();
  const v = useLiveQuery((db) => ({ accounts: listAccounts(db).filter((a) => a.history_of == null), chosen: spendingAccountIds(db) }));
  const toggle = (id: string, on: boolean) => setSpendingAccounts(getCtx(), on ? [...v.chosen, id] : v.chosen.filter((x) => x !== id));
  return (
    <Card style={{ gap: SPACE.xs }}>
      <AppText variant="caption" tone="secondary">
        {v.chosen.length
          ? 'Safe to spend today comes from the money in these accounts, after bills still due.'
          : 'Turn on the accounts you spend from. Leave savings off.'}
      </AppText>
      {v.accounts.map((a, i) => (
        <View key={a.id}>
          {i > 0 && <Divider />}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: TOUCH }}>
            <AppText variant="body" style={{ flex: 1 }}>{a.name}</AppText>
            <Switch
              value={v.chosen.includes(a.id)}
              onValueChange={(on) => toggle(a.id, on)}
              trackColor={{ true: colors.accent }}
              accessibilityLabel={`Spend from ${a.name}`}
              testID={`spending-account-${a.name}`}
            />
          </View>
        </View>
      ))}
    </Card>
  );
}
