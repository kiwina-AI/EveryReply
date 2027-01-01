// The password rule and the administrator username rule, enforced on the server
// only. The sentence lists exactly the missing items in a fixed order.
import { t } from '../../../core/src/strings.js';

/** Longer passwords are refused by the route schema before any hashing. */
export const MAX_PASSWORD_CHARS = 1024;

/** @returns {null | {error:string, code:string, rules:string}} */
export function checkPassword(pw) {
  const p = typeof pw === 'string' ? pw : '';
  const missing = [];
  if ([...p].length < 12) missing.push(t('api.error.password.too-weak.missing.length'));
  if (!/[A-Z]/.test(p)) missing.push(t('api.error.password.too-weak.missing.capital'));
  if (!/[^A-Za-z0-9\s]/.test(p)) missing.push(t('api.error.password.too-weak.missing.symbol'));
  if (missing.length === 0) return null;
  const list = missing.length === 1 ? missing[0] : missing.slice(0, -1).join(', ') + ' and ' + missing.at(-1);
  return { error: t('api.error.password.too-weak', { missing: list }), code: 'password_too_weak', rules: t('api.password.rules') };
}

// Exactly one at-sign, a character on each side, and no whitespace, control or format character anywhere.
export function normaliseEmail(v) {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return /^[^\s@\p{Cc}\p{Cf}]+@[^\s@\p{Cc}\p{Cf}]+$/u.test(e) && e.length <= 254 ? e : null;
}
