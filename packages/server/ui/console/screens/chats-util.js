// Chats helpers: the times the screen shows. Direction comes from core dirOf.
const TIME = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit' });
const DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });

/** "05:18 AM" for today, else "Nov 30 06:18 PM". */
export function stamp(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return DAY.format(d) === DAY.format(new Date()) ? TIME.format(d) : SHORT.format(d).replace(',', '');
}

/** Date and time parts for the details card. */
export function parts(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? { date: '', time: '' } : { date: DATE.format(d), time: TIME.format(d) };
}
