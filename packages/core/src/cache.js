// The way to create an in-process cache. Each cache declares its key
// (every input that changes the value), its lifetime and the events that empty
// it; the registry lists every cache for tests.

/** @type {Map<string, any>} */
const REGISTRY = new Map();

/**
 * @param {{name:string, key:string[], ttlMs:number|(()=>number), invalidateOn:string[], max?:number, now?:()=>number}} spec
 */
export function cache(spec) {
  if (!spec.name || !Array.isArray(spec.key) || spec.key.length === 0 || !Array.isArray(spec.invalidateOn)) {
    throw new Error('cache: name, key and invalidateOn are required');
  }
  const now = spec.now ?? Date.now;
  const max = spec.max ?? 1000;
  /** @type {Map<string, {value:any, at:number}>} */
  const map = new Map();
  const ttl = () => (typeof spec.ttlMs === 'function' ? spec.ttlMs() : spec.ttlMs);
  const keyOf = (parts) => JSON.stringify(spec.key.map((k) => parts?.[k] ?? null));

  const c = {
    spec,
    get(parts) {
      const k = keyOf(parts);
      const e = map.get(k);
      if (!e) return undefined;
      if (now() - e.at >= ttl()) { map.delete(k); return undefined; }
      return e.value;
    },
    set(parts, value) {
      const k = keyOf(parts);
      map.delete(k);
      map.set(k, { value, at: now() });
      while (map.size > max) map.delete(map.keys().next().value);
      return value;
    },
    delete(parts) { return map.delete(keyOf(parts)); },
    clear() { map.clear(); },
    /** Empty the cache when one of its declared events happens. */
    notify(event) { if (spec.invalidateOn.includes(event)) map.clear(); },
    get size() { return map.size; },
  };
  REGISTRY.set(spec.name, c);
  return c;
}

export function registeredCaches() { return [...REGISTRY.values()]; }
