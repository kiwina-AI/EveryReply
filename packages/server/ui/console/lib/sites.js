// The site list: one read of GET /api/tenants, and the open site chosen from it.
import { api } from './net.js';
import { state, update } from './store.js';
import { setCurrent } from './site.js';

export async function loadSites() {
  const r = await api('/api/tenants');
  const sites = r?.tenants || [];
  update((s) => { s.sites = sites; });
  const keep = sites.some((x) => x.id === state.current) ? state.current : sites[0]?.id ?? null;
  setCurrent(keep);
  return sites;
}

/** Applies a changed field to the cached record of one site. */
export function patchSite(scope, fields) {
  // The list of sites is every site's record, not the open screen's: a save that lands
  // after another site is opened still brings the saved site's record up to date.
  update((s) => { const site = s.sites.find((x) => x.id === scope.site); if (site) Object.assign(site, fields); });
}
