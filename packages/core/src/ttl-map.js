// A bounded in-process map whose entries expire: at most maxEntries
// keys, the oldest evicted first; each entry carries its own lifetime.

export class TtlMap {
  /** @param {{maxEntries:number, now?:() => number}} opts */
  constructor({ maxEntries, now = Date.now }) {
    this.max = maxEntries;
    this.now = now;
    /** @type {Map<string, {value:any, until:number}>} */
    this.map = new Map();
  }

  /** @param {string} key */
  get(key) {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.until <= this.now()) { this.map.delete(key); return undefined; }
    return e.value;
  }

  /** @param {string} key @param {any} value @param {number} ttlMs */
  set(key, value, ttlMs) {
    this.map.delete(key);
    this.map.set(key, { value, until: this.now() + ttlMs });
    if (this.map.size > this.max) this.prune();
    return this;
  }

  /** Drop expired entries, then the oldest until within the bound. */
  prune() {
    const t = this.now();
    for (const [k, e] of this.map) if (e.until <= t) this.map.delete(k);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }

  get size() { return this.map.size; }

  clear() { this.map.clear(); }
}
