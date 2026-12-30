// Preview tickets: the shell ticket (`t`) and the
// ask ticket (`pa`), each signed under its own purpose key. A ticket is honoured
// only while its administrator exists, the epoch matches and the holder is
// active; the shared factory is what every route consults.
import { nowMs } from '../util/clock.js';
import { purposeKey, signToken, verifyToken } from '../auth/session.js';

export const FRAME_LIFETIME_S = 120;
export const ASK_MAX_S = 43200;
export const SITE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const TICKET = /^[A-Za-z0-9_.-]{1,1000}$/;

/**
 * @typedef {{uid:string, epoch:number, site:string}} TicketHolder
 * @param {{keys:{session:Buffer}, store:{getAdmin(id:string):Promise<any>},
 *   activity:{periodMs():Promise<number>, holderActive(uid:string):Promise<boolean>}}} ctx
 * @param {{now?:() => number}} [o]
 */
export function createPreviewTickets(ctx, o = {}) {
  const now = o.now ?? (() => nowMs(ctx));
  const keys = {
    frame: purposeKey(ctx.keys.session, 'preview-ticket'),
    ask: purposeKey(ctx.keys.session, 'preview-ask-ticket'),
  };

  /** Seconds an ask ticket lasts: the idle period rounded up, at most 12 hours. */
  async function askLifetimeS() {
    const period = await ctx.activity.periodMs();
    if (period <= 1000) return ASK_MAX_S;
    return Math.min(ASK_MAX_S, Math.ceil(period / 1000));
  }

  /** @param {'frame'|'ask'} kind @param {string} siteId @param {{id:string, epoch:number}} admin @param {number} lifetime */
  function mint(kind, siteId, admin, lifetime) {
    if (!SITE_ID.test(siteId)) throw new Error('preview tickets: malformed site id');
    return signToken(keys[kind], { t: siteId, u: admin.id, e: admin.epoch, x: Math.floor(now() / 1000) + lifetime });
  }

  /**
   * @param {'frame'|'ask'} kind @param {string} siteId @param {unknown} ticket
   * @returns {Promise<TicketHolder|null>}
   */
  async function verify(kind, siteId, ticket) {
    if (typeof ticket !== 'string' || !TICKET.test(ticket) || typeof siteId !== 'string' || !SITE_ID.test(siteId)) return null;
    const p = verifyToken(keys[kind], ticket);
    if (!p || typeof p.t !== 'string' || typeof p.u !== 'string' || typeof p.e !== 'number' || typeof p.x !== 'number') return null;
    if (!Number.isFinite(p.e) || !Number.isFinite(p.x) || p.x <= Math.floor(now() / 1000) || p.t !== siteId) return null;
    const admin = await ctx.store.getAdmin(p.u);
    if (!admin || admin.session_epoch !== p.e) return null;
    if (!(await ctx.activity.holderActive(p.u))) return null;
    return { uid: p.u, epoch: p.e, site: p.t };
  }

  return {
    askLifetimeS,
    /** A 120-second shell ticket. @param {string} siteId @param {{id:string, epoch:number}} admin */
    mintFrame: (siteId, admin) => mint('frame', siteId, admin, FRAME_LIFETIME_S),
    /** An ask ticket for the idle period. @param {string} siteId @param {{id:string, epoch:number}} admin */
    mintAsk: async (siteId, admin) => mint('ask', siteId, admin, await askLifetimeS()),
    /** @param {string} siteId @param {unknown} ticket */
    verifyFrame: (siteId, ticket) => verify('frame', siteId, ticket),
    /** @param {string} siteId @param {unknown} ticket */
    verifyAsk: (siteId, ticket) => verify('ask', siteId, ticket),
  };
}
