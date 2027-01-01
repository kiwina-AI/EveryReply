// The credential filter. Provider error text is passed through it
// where it is created, and the logger applies it again. Every vendor key shape
// the product meets is listed here; the generic rules
// (two asterisks, prefixed words, runs of 24+) catch what the list misses.
import { cutText } from './cut.js';

const REDACTED = '[redacted]';

/** Ordered rules; each replaces a credential-shaped substring. */
const RULES = [
  // The user and password an address carries before its host (https://user:pass@host): the scheme and host stay.
  /(\b[a-z][a-z0-9+.-]{0,31}:\/\/)[^\s/?#@]{1,256}(?=@)/gi,
  // Bearer and Basic values in an echoed header.
  /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{4,}/gi,
  // A value after a credential-named key in JSON, a header or a query string.
  /((?:api[_-]?key|x-api-key|secret|password|passwd|token|authorization|access[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',;&}]{4,}/gi,
  // OpenAI (sk-, sk-proj-, sk-svcacct-), Anthropic (sk-ant-), er_ API keys.
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{6,}/g,
  /\ber_[a-f0-9]{6,}_[A-Za-z0-9_-]{6,}/gi,
  // GitHub personal, OAuth, app and fine-grained tokens.
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g,
  // Slack tokens and webhook paths.
  /\bxox[abposr]-[A-Za-z0-9-]{8,}/g,
  /hooks\.slack\.com\/services\/[A-Za-z0-9/]+/g,
  // AWS access key ids, and secret keys (40 characters of base64).
  /\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[A-Z0-9]{16}\b/g,
  /(?<![A-Za-z0-9/+=])[A-Za-z0-9/+=]{40}(?![A-Za-z0-9/+=])/g,
  // Generic rules.
  // A whole run of non-space holding **: anchored at the run's start, read once.
  /(?<!\S)(?=\S*\*\*)\S+/g,
  /\b(?:sk|pk|rk|ak|key|token|bearer)[-_]\w{6,}/gi,
  // A run of three or more lower-case words that holds a credential word and one word of ten or more characters.
  /(?<![\w-])(?=[a-z0-9-]*(?<![a-z0-9])(?:sk|pk|rk|ak|key|keys|token|secret|bearer|pass|password)(?![a-z0-9]))(?=[a-z0-9-]*(?<![a-z0-9])[a-z0-9]{10,}(?![a-z0-9]))[a-z0-9]+(?:-[a-z0-9]+){2,}(?![\w-])/g,
  /[A-Za-z0-9_-]{24,}/g,
];

/**
 * The run-of-24 rule spares a model name: lower-case words of at most twelve
 * characters joined by at least two hyphens, none of them a credential word,
 * never a UUID.
 */
const MODEL_NAME = /^(?!.*(?:^|-)(?:sk|pk|rk|ak|key|keys|token|secret|bearer|pass|password)(?:-|$))[a-z][a-z0-9.]{0,11}(?:-[a-z0-9.]{1,12}){2,}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LONG_RUN = RULES[RULES.length - 1];

/**
 * Replace every credential-shaped substring with "[redacted]".
 * @param {unknown} value
 * @returns {string}
 */
export function withoutKeys(value) {
  let text = typeof value === 'string' ? value : String(value ?? '');
  for (const rule of RULES) {
    text = text.replace(rule, (match, keep) => {
      if (rule === LONG_RUN && MODEL_NAME.test(match) && !UUID.test(match)) return match;
      return typeof keep === 'string' && match.startsWith(keep) ? keep + REDACTED : REDACTED;
    });
  }
  return text;
}

/**
 * Redact, then cut to at most max characters.
 * @param {unknown} value @param {number} max
 */
export function redactedCut(value, max) {
  return cutText(withoutKeys(value), max);
}
