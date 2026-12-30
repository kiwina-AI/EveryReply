// The printed "SET UP YOUR ADMIN ACCOUNT" block, used at start-up and by reset-admin.
import { t } from '../../../core/src/strings.js';

function wrap(text, indent, width = 72) {
  const lines = [];
  let line = indent;
  for (const word of text.split(' ')) {
    const next = line === indent ? line + word : line + ' ' + word;
    if (next.length > width && line !== indent) {
      lines.push(line);
      line = indent + word;
    } else line = next;
  }
  lines.push(line);
  return lines;
}

/** @param {{base:string|null, port:number, token:string, ttlMs:number}} o */
export function setupBlock(o) {
  const address = o.base ?? `http://localhost:${o.port}`;
  const rule = t('cli.setup-link.rule');
  const out = [rule, '  ' + t('cli.setup-link.heading'), '', '      ' + t('cli.setup-link.url', { address, token: o.token }), '',
    '  ' + t('cli.setup-link.instruction'), '', ...wrap(t('cli.setup-link.expiry', { minutes: Math.round(o.ttlMs / 60000) }), '  ')];
  if (!o.base) out.push(...wrap(t('cli.setup-link.localhost-hint'), '  '));
  out.push(rule);
  return out.join('\n') + '\n';
}
