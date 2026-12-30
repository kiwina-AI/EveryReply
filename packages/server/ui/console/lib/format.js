// Dates, sizes and money as the console shows them.
import { t } from './t.js';

const WHEN = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** "Nov 1 04:34 AM" */
export function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : WHEN.format(d).replace(',', '');
}

const SYMBOLS = { USD: 'usd', EUR: 'eur', GBP: 'gbp', ILS: 'ils' };

/** Money with the currency's symbol, else the code after the amount. */
export function money(amount, currency = 'USD', digits = 2) {
  const n = Number(amount || 0).toFixed(digits);
  const key = SYMBOLS[String(currency).toUpperCase()];
  return key ? t('console.money.symbol-prefixed', { symbol: t(`console.money.symbol.${key}`), amount: n })
    : t('console.money.code-suffixed', { amount: n, currency });
}

/** File size in B, KB or MB. */
export function size(bytes) {
  if (bytes < 1024) return t('console.common.file-size.bytes', { n: bytes });
  if (bytes < 1024 * 1024) return t('console.common.file-size.kb', { n: Math.round(bytes / 1024) });
  return t('console.common.file-size.mb', { n: (bytes / 1048576).toFixed(1) });
}
