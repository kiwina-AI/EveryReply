// A provider address with a user name and password reaches no API key holder;
// the signed-in administrator, who edits it, reads it whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemApp, as } from './helpers/system-app.js';

test('no API key reads the user name or password of a provider address', async () => {
  const a = await systemApp({ env: { LLM_PROVIDER: 'compat', LLM_MODEL: 'm', LLM_BASE_URL: 'https://svc:hunter2-pass@llm.bakery.example/v1',
    LLM_FALLBACK_PROVIDER: 'compat', LLM_FALLBACK_MODEL: 'm', LLM_FALLBACK_BASE_URL: 'https://svc:hunter2-pass@llm2.bakery.example/v1',
    PRICE_SOURCE_URL: 'https://svc:hunter2-pass@prices.bakery.example/list.json' } });
  try {
    for (const scope of ['read', 'full']) for (const url of ['/api/llm/config', '/api/llm', '/api/system', '/api/limits', '/api/system/pricing', '/api/system/pricing/lookup?provider=openai&model=m']) {
      const r = await a.inject({ url, headers: as(a, scope) });
      if (r.statusCode !== 200) continue;
      assert.ok(!r.body.includes('hunter2-pass'), `${scope} ${url}: ${r.body.slice(0, 300)}`);
      if (url !== '/api/llm/config') continue;
      assert.equal(r.statusCode, 200);
      assert.ok(!r.body.includes('hunter2-pass') && !r.body.includes('svc:'), `${scope}: ${r.body.slice(0, 300)}`);
      assert.ok(r.body.includes('llm.bakery.example'), 'the address is not in the view');
    }
  } finally { await a.close(); }
});

test('property: a base address shows no user part, whether or not it parses as an address', async () => {
  const fc = (await import('fast-check')).default;
  const { shownAddress } = await import('../src/services/pricing.js');
  const scheme = fc.constantFrom('', 'https://', 'http://', '//', 'user:', 'ftp:');
  const host = fc.constantFrom('llm.example.com', 'x y.example', '10.0.0.5:8080', 'h');
  fc.assert(fc.property(scheme, host, fc.constantFrom('/v1', '', '/a b'), (sc, h, path) => {
    const shown = shownAddress(`${sc}admin:hunter2secret@${h}${path}`);
    assert.ok(!shown.includes('hunter2secret') && !shown.includes('admin'), shown);
    assert.ok(shown.includes(h.split(':')[0].split(' ')[0]), shown);
  }));
});
