// The definition of store behaviour. Runtime-neutral: a runner passes a
// factory for fresh stores and its own test and assert functions, and every
// back end (JSON file, Postgres, D1) must pass every case it implements.
import { siteCases } from './store-conformance-sites.js';
import { contentCases } from './store-conformance-content.js';
import { systemCases } from './store-conformance-system.js';
import { makeClock, MENU_SIZE } from './store-conformance-kit.js';

export * from './store-conformance-kit.js';

/**
 * @typedef {{now:() => number, advance:(ms:number) => void, set:(ms:number) => void}} Clock
 * @typedef {{equal:Function, deepEqual:Function, ok:Function}} Assert
 * @typedef {{store:any, reopen:() => Promise<any>}} Fresh
 * @typedef {{s:any, clock:Clock, assert:Assert, reopen:() => Promise<any>, menuSize:number}} Ctx
 * @typedef {{title:string, methods:string[], run:(ctx:Ctx) => Promise<void>}} Case
 */

/** @type {Case[]} */
export const CONFORMANCE_CASES = [...siteCases, ...contentCases, ...systemCases];

/** Every store method some case exercises. */
export function conformanceMethods() {
  return new Set(CONFORMANCE_CASES.flatMap((c) => c.methods));
}

/**
 * Register every case with the runner.
 * @param {{name:string, fresh:(o:{now:() => number, menuSize:number}) => Promise<Fresh>,
 *   test:(title:string, fn:() => Promise<void>) => any, assert:Assert, only?:(c:Case) => boolean}} o
 */
export function defineStoreConformance(o) {
  for (const c of CONFORMANCE_CASES) {
    if (o.only && !o.only(c)) continue;
    o.test(`${o.name}: ${c.title}`, async () => {
      const clock = makeClock();
      const { store, reopen } = await o.fresh({ now: clock.now, menuSize: MENU_SIZE });
      const ctx = { s: store, clock, assert: o.assert, menuSize: MENU_SIZE,
        reopen: async () => { ctx.s = await reopen(); return ctx.s; } };
      try {
        await c.run(ctx);
      } finally {
        await ctx.s.close();
      }
    });
  }
}

