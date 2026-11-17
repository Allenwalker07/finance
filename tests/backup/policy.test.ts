import { autoBackupDue } from '../../src/backup/policy';

describe('automatic backup policy', () => {
  const now = '2026-10-26T12:00:00.000Z';
  it('runs when the last backup is over 24 hours old and something changed since', () => {
    expect(autoBackupDue('2026-10-25T11:59:00.000Z', '2026-10-25T20:00:00.000Z', now)).toBe(true);
  });
  it('waits when the last backup is recent, or nothing changed', () => {
    expect(autoBackupDue('2026-10-25T12:30:00.000Z', '2026-10-26T11:00:00.000Z', now)).toBe(false);
    expect(autoBackupDue('2026-10-20T12:00:00.000Z', '2026-10-19T09:00:00.000Z', now)).toBe(false);
  });
  it('first backup as soon as there is data; none for an empty app', () => {
    expect(autoBackupDue(null, '2026-10-26T11:00:00.000Z', now)).toBe(true);
    expect(autoBackupDue(null, null, now)).toBe(false);
  });
});
