/** What Home's backup card shows. Pure, so the rules are tested without the screen. */

/** Below this many transactions, and with no backup yet, Home leaves backups out: a new user has little to lose. */
export const BACKUP_CARD_FROM = 10;

export type BackupCard = { text: string; stale: boolean } | null;

/**
 * @param totalTransactions every transaction ever recorded (not deleted)
 * @param daysSinceBackup / daysSinceShared whole days since the last backup / since one was saved off the phone; null if never
 */
export function backupCard(totalTransactions: number, daysSinceBackup: number | null, daysSinceShared: number | null): BackupCard {
  if (daysSinceBackup === null && totalTransactions < BACKUP_CARD_FROM) return null;
  const stale = daysSinceBackup === null || daysSinceBackup >= 7;
  if (daysSinceBackup === null) return { text: 'No backup yet · keeps a copy if your phone is lost or reset', stale };
  return { text: `Last backup ${ago(daysSinceBackup)} · ${daysSinceShared === null ? 'not yet saved off the phone' : `saved off the phone ${ago(daysSinceShared)}`}`, stale };
}

function ago(days: number): string {
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}
