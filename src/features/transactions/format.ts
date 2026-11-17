import { addDays, localToday } from '../../domain/period';

/** "Today", "Yesterday", or "Sat, 4 Oct" (year added when not this year). */
export function dayHeading(date: string, today = localToday()) {
  if (date === today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  });
}
