/**
 * The free Apple ID signing lasts 7 days (Deliverable 8): warn from day 5, so there's time to
 * reinstall from the Mac before the app stops opening. Reinstalling keeps all data.
 */
export const WARN_DAYS_LEFT = 2;

/** Pull ExpirationDate out of an embedded.mobileprovision (a signed plist; the XML is plain text inside). */
export function profileExpiry(provision: string): string | null {
  const m = /<key>ExpirationDate<\/key>\s*<date>([^<]+)<\/date>/.exec(provision);
  return m ? m[1] : null;
}

export type SigningStatus = { expiresAt: string; hoursLeft: number; warn: boolean; expired: boolean };

export function signingStatus(expiresAt: string, now: Date): SigningStatus {
  const hoursLeft = Math.floor((Date.parse(expiresAt) - now.getTime()) / 3_600_000);
  return { expiresAt, hoursLeft, warn: hoursLeft <= WARN_DAYS_LEFT * 24, expired: hoursLeft < 0 };
}

/** "today at 8:46 pm", "tomorrow", "in 2 days". */
export function whenText(s: SigningStatus): string {
  if (s.hoursLeft < 24) return s.hoursLeft <= 1 ? 'within the hour' : `in ${s.hoursLeft} hours`;
  const days = Math.floor(s.hoursLeft / 24);
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}
