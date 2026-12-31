// Whether the primary AI provider failed on its last attempt, by the one rule every
// card, chip and mark reads: a failure after its last answer is a failure.

/**
 * The primary's last failure kind while no answer of its own has come since, else null.
 * @param {{last_failure_kind?:string|null, last_failure_at?:string|null, last_answer_role?:string|null, last_answer_at?:string|null}} l
 */
export function primaryFailing(l) {
  if (!l?.last_failure_kind) return null;
  const answeredSince = l.last_answer_role === 'primary' && String(l.last_answer_at ?? '') > String(l.last_failure_at ?? '');
  return answeredSince ? null : l.last_failure_kind;
}
