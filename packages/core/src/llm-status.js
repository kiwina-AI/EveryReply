// In-memory provider state for the console since process start (GET /api/llm,
// the Overview). Every detail stored here is already redacted and is cut to 300
// characters; the primary's and the backup's failure kinds are kept apart.
import { failureKind } from './llm-error.js';
import { redactedCut } from './text.js';

const DETAIL_CHARS = 300;

export function createProviderStatus(now = () => Date.now()) {
  const s = {
    failovers: 0,
    last_failover_at: null,
    last_error: null,
    last_answer_provider: null,
    last_answer_role: null,
    last_answer_at: null,
    total_failures: 0,
    last_failure_at: null,
    last_failure_detail: null,
    last_failure_kind: null,
    last_backup_failure_kind: null,
  };
  const iso = () => new Date(now()).toISOString();
  return {
    /** @param {import('./llm-error.js').LlmError} primaryErr */
    failover(primaryErr) {
      s.failovers += 1;
      s.last_failover_at = iso();
      s.last_error = redactedCut(primaryErr.message, DETAIL_CHARS);
    },
    /** @param {string} provider @param {'primary'|'backup'} role */
    answered(provider, role) {
      s.last_answer_provider = provider;
      s.last_answer_role = role;
      s.last_answer_at = iso();
    },
    /** A failed chain: err is the raised error; err.primary is set when both failed. */
    failed(err) {
      s.total_failures += 1;
      s.last_failure_at = iso();
      s.last_failure_detail = redactedCut(err.message, DETAIL_CHARS);
      if (err.primary) {
        s.last_failure_kind = failureKind(err.primary);
        s.last_backup_failure_kind = failureKind(err);
      } else {
        s.last_failure_kind = failureKind(err);
        s.last_backup_failure_kind = null;
      }
    },
    snapshot() { return { ...s }; },
  };
}
