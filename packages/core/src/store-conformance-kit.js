// Helpers shared by the store conformance cases. Runtime-neutral.

/** The clock every case starts from: 2026-01-15T09:30:00.000Z. */
export const START_MS = Date.UTC(2026, 0, 15, 9, 30, 0, 0);
export const MENU_SIZE = 4;

/** @returns {{now:() => number, advance:(ms:number) => void, set:(ms:number) => void}} */
export function makeClock(start = START_MS) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; }, set: (ms) => { t = ms; } };
}

/** A prototype-free object compared as a plain one. */
export const plain = (o) => (o && typeof o === 'object' ? { ...o } : o);

/** Ids that name no row: unknown, prototype names, malformed. */
export const BAD_IDS = Object.freeze([
  '00000000-0000-4000-8000-000000000000', 'constructor', '__proto__', 'toString', 'hasOwnProperty',
  'not-a-uuid', '', '1; DROP TABLE tenants',
]);

/** Create a primary site and return it. */
export async function primary(s, name = 'shop.example.com') {
  const r = await s.createTenant({ name, site_url: 'https://shop.example.com/' });
  if (!r.ok) throw new Error('conformance: primary site not created');
  return r.row;
}

/** Create a temporary site expiring after `hours`. */
export async function temporary(s, clock, url = 'https://www.example.com/', hours = 24) {
  const r = await s.createTenant({ name: 'example.com', site_url: url, robots_mode: 'obey',
    expires_at: new Date(clock.now() + hours * 3_600_000).toISOString() });
  if (!r.ok) throw new Error('conformance: temporary site not created');
  return r.row;
}

/** An attachment object naming a fresh file id. */
export function attachment(id, name = 'menu.pdf') {
  return { id, name, mime: 'application/pdf', inline: false, size: 1234 };
}

/** Assert a promise resolves (never rejects) to the expected value. */
export async function resolvesTo(assert, p, want, label) {
  let got;
  try { got = await p; } catch (err) { throw new Error(`${label}: rejected (${err?.message})`); }
  assert.deepEqual(got, want, label);
}
