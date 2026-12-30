// The provider gaps the Overview lists as rows, and the sidebar marks: one rule read by the
// server's attention rows and the console's sidebar dot, which can never disagree on a gap.

/**
 * The kinds of the provider rows, in the order the Overview lists them.
 * @param {{keyMissing:boolean, configGaps:boolean, backup:boolean}} p
 *   keyMissing: the primary key is not set; configGaps: the primary lacks another setting;
 *   backup: a backup provider is armed
 * @returns {('nokey'|'llmconfig'|'nobackup')[]}
 */
export function providerGaps({ keyMissing, configGaps, backup }) {
  /** @type {('nokey'|'llmconfig'|'nobackup')[]} */
  const out = [];
  if (keyMissing && !backup) out.push('nokey');
  if (configGaps) out.push('llmconfig');
  if (!backup && !keyMissing) out.push('nobackup');
  return out;
}
