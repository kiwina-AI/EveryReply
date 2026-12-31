// Start-up warnings derived from the configuration in force.
import { t } from '../../../core/src/strings.js';
import { settingOf } from '../../../core/src/config.js';

/** @returns {{text:string, fields?:object}[]} */
export function startupWarnings(config, unreadable) {
  const out = [];
  for (const name of unreadable) {
    if (name === 'ADMIN_TOKEN') continue;
    const s = settingOf(name);
    out.push({ text: 'config.unreadable', fields: { name, default: s.secret ? undefined : (s.def ?? null) } });
  }
  if (config.ADMIN_TOKEN) out.push({ text: t('cli.startup.admin-token-ignored') });
  if (config.CLIENT_IP_HEADER && !config.ORIGIN_SECRET) out.push({ text: t('cli.startup.client-ip-header-unlocked', { header: config.CLIENT_IP_HEADER }) });
  if (config.ORIGIN_SECRET && !config.CLIENT_IP_HEADER) out.push({ text: t('cli.startup.client-ip-header-unset') });
  if (config.TRUST_PROXY === '1' && !config.ORIGIN_SECRET) out.push({ text: t('cli.startup.trust-proxy-unlocked') });
  if (config.SPEND_LIMIT === 0) out.push({ text: t('cli.startup.spend-limit-off') });
  if (config.DEMO_ALLOW_PRIVATE_ADDRESSES === true) out.push({ text: t('cli.startup.demo-private-addresses') });
  if (!config.DATABASE_URL) out.push({ text: t('cli.startup.json-store', { path: config.JSON_STORE_PATH }) });
  return out;
}
