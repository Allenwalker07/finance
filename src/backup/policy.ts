/** When an automatic backup is due (Deliverable 8). Pure, so it is unit-tested. */

export const AUTO_BACKUP_HOURS = 24;

/**
 * Due on app open when the last backup is more than 24 hours old and something changed since it
 * (any audited write). With no backup at all, due as soon as there is any data.
 */
export function autoBackupDue(lastBackupAt: string | null, lastChangeAt: string | null, now: string): boolean {
  if (!lastChangeAt) return false;
  if (!lastBackupAt) return true;
  return Date.parse(now) - Date.parse(lastBackupAt) > AUTO_BACKUP_HOURS * 3_600_000 && lastChangeAt > lastBackupAt;
}
