// Visible words come only from the strings table through t(). The console reads
// the same table file the server uses and applies the same lookups; the table
// is read before any module that shows a word runs.
import { stringsOf } from '../../../core/src/strings-table.js';

const res = await fetch(new URL('../../../core/strings.json', import.meta.url), { credentials: 'same-origin' });
if (!res.ok) throw new Error(`strings: the table could not be read (${res.status})`);

export const { t, tn, hasString } = stringsOf(await res.json());
