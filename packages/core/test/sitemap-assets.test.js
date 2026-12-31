// A file a sitemap lists (a PDF, a picture, a script) never enters the page
// catalogue, exactly as on the home page: one rule for every discovery source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { createReader } from '../src/reader.js';
import { bindSiteRead, walkSitemaps } from '../src/catalogue.js';
import { ASSET_EXT, isAsset } from '../src/action-links.js';
import { scriptedTransport, tableResolver, publicAddress } from './helpers/net.js';

const urlset = (locs) => `<?xml version="1.0"?><urlset>${locs.map((l) => `<url><loc>${l}</loc></url>`).join('')}</urlset>`;

test('property: every asset extension a sitemap lists, in any case, is left out; every other address is kept', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom(...ASSET_EXT), fc.boolean(), fc.stringMatching(/^[a-z]{1,8}$/), async (ext, upper, name) => {
    const asset = `https://www.bakery.example/files/${name}${upper ? ext.toUpperCase() : ext}`;
    const page = `https://www.bakery.example/${name}`;
    const { transport } = scriptedTransport({ 'https://www.bakery.example/sitemap.xml': urlset([asset, page]) });
    const { resolve } = tableResolver({ 'www.bakery.example': [publicAddress()] });
    const bound = bindSiteRead(createReader({ transport, resolve }), { siteUrl: 'https://www.bakery.example/', consent: 'owner', robotsMode: 'warn' });
    const w = await walkSitemaps('https://www.bakery.example', { ...bound, base: 'bakery.example', maxPages: 10 });
    assert.ok(isAsset(new URL(asset)));
    assert.deepEqual(w.pages, [page]);
  }), { numRuns: 60 });
});
