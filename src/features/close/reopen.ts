/** When a change hits a closed month: offer to reopen it, then retry the change. */
import { Alert } from 'react-native';

import type { PeriodClosedError } from '../../services/context';
import { reopenPeriod } from '../../services/periodService';
import { getCtx } from '../../state/appDb';
import { showToast } from '../../state/toast';

export function monthOfKey(key: string): string {
  return new Date(`${key}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

export function askReopen(e: PeriodClosedError, retry: () => void): void {
  const month = monthOfKey(e.periodKey);
  Alert.alert(`${month} is closed`, `Reopen ${month} to make this change? Its totals may change; you can close it again afterwards from Settings › Close a month.`, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: `Reopen ${month.split(' ')[0]}`,
      onPress: () => {
        try {
          reopenPeriod(getCtx(), e.periodKey);
          retry();
        } catch (err) {
          showToast(String(err), { tone: 'error' });
        }
      },
    },
  ]);
}
