// The Chats screen's retention choices.

const RETENTION = [['0', 'none'], ['7', '7'], ['30', '30'], ['90', '90'], ['365', '365'], ['forever', 'forever']];

/**
 * The retention choices, with a stored period the list does not offer (one set
 * through the API, such as 14 days) shown in its place, never as the first choice.
 * @param {string} ret
 * @param {(key: string) => string} t
 * @param {(key: string, count: number, vars?: object) => string} tn
 * @returns {Array<[string, string]>}
 */
export function retentionOptions(ret, t, tn) {
  /** @type {Array<[string, string]>} */
  const out = RETENTION.map(([v, k]) => [v, t('console.chats.retention.option.' + k)]);
  if (!/^\d+$/.test(ret) || RETENTION.some(([v]) => v === ret)) return out;
  const n = Number(ret);
  const at = out.findIndex(([v]) => v === 'forever' || Number(v) > n);
  out.splice(at, 0, [ret, tn('console.system.uptime.days', n, { n })]);
  return out;
}
