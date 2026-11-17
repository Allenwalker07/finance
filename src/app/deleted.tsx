import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AppText, Card, Chip, EmptyState, Screen } from '../design/components';
import { SPACE, TOUCH } from '../design/tokens';
import { TxListRow } from '../features/transactions/TxListRow';
import { listActivity } from '../services/activityQueries';
import { restoreTx } from '../services/transactionService';
import { TRASH_DAYS } from '../services/trashService';
import { getCtx, useLiveQuery } from '../state/appDb';
import { showToast } from '../state/toast';

export default function RecentlyDeleted() {
  const rows = useLiveQuery((db) => listActivity(db, { deleted: true }, 500));
  const [now] = useState(() => Date.now());
  const daysLeft = (deletedAt: string) => Math.max(0, TRASH_DAYS - Math.floor((now - Date.parse(deletedAt)) / 86_400_000));
  return (
    <Screen
      modal
      title="Recently deleted"
      subtitle={`Kept for ${TRASH_DAYS} days, then removed for good.`}
      headerRight={
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Done" style={{ minWidth: TOUCH, minHeight: TOUCH, alignItems: 'flex-end', justifyContent: 'center' }}>
          <AppText variant="bodyStrong" tone="accent">Done</AppText>
        </Pressable>
      }
    >
      {rows.length === 0 ? (
        <EmptyState icon="trash" title="Nothing here" body="Deleted transactions stay here for 30 days." />
      ) : (
        <View style={{ gap: SPACE.sm }}>
          {rows.map((r) => (
            <Card key={r.id} style={{ paddingVertical: SPACE.xs }}>
              <TxListRow row={r} />
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: SPACE.sm }}>
                <AppText variant="caption" tone="secondary">{`${daysLeft(r.deleted_at!)} days left`}</AppText>
                <Chip
                  label="Restore"
                  icon="arrow.uturn.backward"
                  onPress={() => {
                    try {
                      restoreTx(getCtx(), r.id);
                      showToast('Restored');
                    } catch (e) {
                      showToast(e instanceof Error ? e.message : String(e), { tone: 'error' });
                    }
                  }}
                />
              </View>
            </Card>
          ))}
        </View>
      )}
    </Screen>
  );
}
