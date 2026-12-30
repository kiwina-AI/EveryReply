// The clock of the server: the context's injected clock when there is one,
// the wall clock otherwise. Every time a request reads or writes goes through here.

/** Milliseconds now. @param {any} [ctx] */
export function nowMs(ctx) { return typeof ctx?.now === 'function' ? ctx.now() : Date.now(); }

/** Whole seconds now, as signed tokens carry them. @param {any} [ctx] */
export function nowS(ctx) { return Math.floor(nowMs(ctx) / 1000); }
