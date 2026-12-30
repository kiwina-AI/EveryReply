// Week order, time lists and time-zone defaults for Opening hours.
export const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** Every half hour from 00:00 to 23:30. */
export const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

/** The region the site belongs to: its country code top-level domain, else the browser's. */
function region(siteUrl) {
  try {
    const tld = new URL(siteUrl).hostname.split('.').pop().toUpperCase();
    if (/^[A-Z]{2}$/.test(tld)) return tld === 'UK' ? 'GB' : tld;
  } catch (err) { return new Intl.Locale(navigator.language).maximize().region || 'US'; }
  return new Intl.Locale(navigator.language).maximize().region || 'US';
}

/** First day (0 = Sunday) and weekend days of the site's region. */
export function weekInfo(siteUrl) {
  const r = region(siteUrl);
  if (r === 'IL') return { first: 0, weekend: [5, 6] };
  try {
    const loc = new Intl.Locale('en-' + r);
    const info = loc.getWeekInfo ? loc.getWeekInfo() : loc.weekInfo;
    if (info) return { first: info.firstDay % 7, weekend: info.weekend.map((d) => d % 7) };
  } catch (err) { return r === 'US' ? { first: 0, weekend: [0, 6] } : { first: 1, weekend: [0, 6] }; }
  return r === 'US' ? { first: 0, weekend: [0, 6] } : { first: 1, weekend: [0, 6] };
}

/** Days in display order. */
export function dayOrder(siteUrl) {
  const { first } = weekInfo(siteUrl);
  return Array.from({ length: 7 }, (_, i) => (first + i) % 7);
}

/** Time zone default: Israel for .il, else the browser's own zone. */
export function defaultZone(siteUrl) {
  if (region(siteUrl) === 'IL') return 'Asia/Jerusalem';
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jerusalem';
}

/** Every zone the browser knows, with the given one included. */
export function zones(current) {
  const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return all.includes(current) ? all : [current, ...all];
}

/** "Tue 04:38" in the zone. */
export function nowIn(tz) {
  try {
    const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return f.format(new Date()).replace(',', '');
  } catch (err) { return ''; }
}
