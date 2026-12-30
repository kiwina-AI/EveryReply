// What the visitor routes share: the site as a visitor may reach it (unknown,
// expired or feature-less demonstrations are unknown), the preview decision
// (staff flag or a valid ask ticket;) and the session id bound.
import { isId } from '../../../core/src/ids.js';
import { SESSION_MAX } from '../../../core/src/answer-upload.js';
import { storedSessionId } from '../../../core/src/store-rules.js';
import { demoLive } from '../../../core/src/try/ask.js';
import { cutText } from '../../../core/src/cut.js';

export const TICKET_MAX = 1000;

/**
 * @param {any} ctx @param {string} id @param {number} nowMs
 * @returns {Promise<any|null>}
 */
export async function siteForVisitor(ctx, id, nowMs) {
  const site = isId(id) ? await ctx.store.getTenant(id) : null;
  if (!site) return null;
  if (site.expires_at && (!ctx.tryFeature || !demoLive(site, nowMs))) return null;
  return site;
}

/**
 * A preview: a staff caller's flag, or a preview ask ticket valid for this
 * site. Without the ticket checker no ticket is valid.
 * @param {any} ctx @param {string} siteId @param {boolean} staffFlag @param {unknown} ticket
 */
export async function previewOf(ctx, siteId, staffFlag, ticket) {
  if (staffFlag) return true;
  if (typeof ticket !== 'string' || ticket === '' || typeof ctx.previewTickets?.verifyAsk !== 'function') return false;
  return Boolean(await ctx.previewTickets.verifyAsk(siteId, ticket.slice(0, TICKET_MAX)));
}

/**
 * The client's session id in the one form the store keeps it, or null: every comparison with a
 * stored turn's session id compares like with like.
 * @param {unknown} v
 */
export function sessionIdOf(v) {
  return typeof v === 'string' && v !== '' ? storedSessionId(cutText(v, SESSION_MAX)) : null;
}
