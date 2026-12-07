import { BACKUP_CARD_FROM, backupCard } from '../../src/features/backup/homeCard';

describe('Home backup card', () => {
  it('stays out of the way for a new user with no backup', () => {
    expect(backupCard(0, null, null)).toBeNull();
    expect(backupCard(BACKUP_CARD_FROM - 1, null, null)).toBeNull();
  });

  it('appears once there is something to lose, as a warning while there is no backup', () => {
    expect(backupCard(BACKUP_CARD_FROM, null, null)).toEqual({ text: 'No backup yet · keeps a copy if your phone is lost or reset', stale: true });
  });

  it('always shows once a backup exists, even with few transactions', () => {
    expect(backupCard(0, 0, null)).toEqual({ text: 'Last backup today · not yet saved off the phone', stale: false });
  });

  it('warns when the last backup is a week old', () => {
    expect(backupCard(50, 6, 6)).toEqual({ text: 'Last backup 6 days ago · saved off the phone 6 days ago', stale: false });
    expect(backupCard(50, 7, 1)).toEqual({ text: 'Last backup 7 days ago · saved off the phone yesterday', stale: true });
  });
});
