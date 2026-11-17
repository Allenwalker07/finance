import { profileExpiry, signingStatus, whenText } from '../../src/domain/signing';

const PLIST = '0\x82\x0b\x01<?xml version="1.0"?><plist><dict><key>AppIDName</key><string>x</string>\n\t<key>ExpirationDate</key>\n\t<date>2026-11-02T15:16:14Z</date></dict></plist>\x00\x01';

describe('free signing expiry', () => {
  it('reads the expiry from the embedded profile', () => {
    expect(profileExpiry(PLIST)).toBe('2026-11-02T15:16:14Z');
    expect(profileExpiry('no plist here')).toBeNull();
  });
  it('warns from the last two days, and says when', () => {
    expect(signingStatus('2026-11-02T15:16:14Z', new Date('2026-10-30T15:00:00Z'))).toMatchObject({ warn: false, expired: false });
    const s = signingStatus('2026-11-02T15:16:14Z', new Date('2026-11-01T10:00:00Z'));
    expect(s).toMatchObject({ warn: true, expired: false, hoursLeft: 29 });
    expect(whenText(s)).toBe('tomorrow');
    expect(whenText(signingStatus('2026-11-02T15:16:14Z', new Date('2026-11-02T10:00:00Z')))).toBe('in 5 hours');
    expect(signingStatus('2026-11-02T15:16:14Z', new Date('2026-11-03T00:00:00Z')).expired).toBe(true);
  });
});
