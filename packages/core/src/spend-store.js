// The narrow store interface the meter, the prices, the visitor admission and
// the visitor check need, and the UTC period keys every counter uses (one
// period rule for tiles and rows). Every store (JSON, Postgres, D1) provides it.

/**
 * @typedef {{cost:number, in:number, out:number, calls:number}} UsageRow
 * @typedef {{amount:number, window:'day'|'month', currency:string, updatedAt?:string|null}} Quota
 * @typedef {object} SpendStore
 * @property {(key:string, period:string, delta:Partial<UsageRow>) => Promise<UsageRow>} usageAdd
 *   Atomic increment of one usage row, created at zero if absent; returns the row
 *   after the increment. Negative deltas release a reservation (never below 0).
 * @property {(key:string, period:string) => Promise<UsageRow|null>} usageGet
 * @property {(key:string) => Promise<Quota|null>} quotaGet
 * @property {(key:string, value:Quota|null) => Promise<void>} quotaSet
 *   null deletes; a write refreshes updatedAt.
 * @property {(name:string) => Promise<any>} settingGet  undefined when absent
 * @property {(name:string, value:any) => Promise<void>} settingSet  null deletes
 * @property {(name:string) => Promise<string|null>} secretGet
 * @property {(name:string, make:() => string) => Promise<string>} secretGetOrCreate
 */

/** @param {number} nowMs */
export function dayPeriod(nowMs) { return new Date(nowMs).toISOString().slice(0, 10); }

/** @param {number} nowMs */
export function monthPeriod(nowMs) { return new Date(nowMs).toISOString().slice(0, 7); }

/** @param {'day'|'month'|string} window @param {number} nowMs */
export function periodOf(window, nowMs) {
  return window === 'month' ? monthPeriod(nowMs) : dayPeriod(nowMs);
}

/** A stored boolean reads as on when it is true or "true". */
export function storedFlag(v) { return v === true || v === 'true'; }
