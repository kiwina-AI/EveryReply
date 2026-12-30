// The source of user-facing words. Keys come from the strings table,
// which holds the product wording verbatim; an unknown key is a programming error.
import STRINGS from '../strings.json' with { type: 'json' };
import { stringsOf } from './strings-table.js';

export const { hasString, t, tn, declareStrings, allStringKeys } = stringsOf(STRINGS);
