// The sidebar's provider dot and the Overview's provider rows are made by one rule: over every
// key, setting and backup state, and every set of dismissed rows, the dot shows exactly when a
// provider row stands that the operator has not dismissed, and its title is that row's title.
import './helpers/browser-modules.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { attentionRows } from '../src/sites/attention.js';

// The console reads its strings over the network at import; in Node the same address is the file.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const name = String(url);
  if (!name.startsWith('file:')) return realFetch(url, init);
  const asked = fileURLToPath(new URL(name));
  const path = asked.endsWith('strings.json') ? fileURLToPath(new URL('../../core/strings.json', import.meta.url)) : asked;
  return new Response(await readFile(path), { status: 200, headers: { 'content-type': 'application/json' } });
};
const { navDot, providerGap } = await import('../ui/console/shell/readouts.js');
globalThis.fetch = realFetch;
const KINDS = new Set(['nokey', 'llmconfig', 'nobackup']);

const rowsFor = (keyMissing, configGaps, backup) => attentionRows({
  site: { enabled: true }, weekTurns: [], totalTurns: 1, overrides: [], readable: 0, limit: 10,
  plan: { backup: backup ? { provider: 'openai' } : null, diagnosis: { primary: [...(keyMissing ? ['key'] : []), ...(configGaps ? ['model'] : [])] } },
  spent: null, turnstile: null, origin: 'https://er.kiwina.ai', covered: () => false,
}).filter((r) => KINDS.has(r.kind)).map((r) => r.kind);

test('the dot stands exactly when an undismissed provider row stands, and names the first of them', () => {
  fc.assert(fc.property(fc.boolean(), fc.boolean(), fc.boolean(), fc.subarray([...KINDS]), (keyMissing, configGaps, backup, dismissed) => {
    const rows = rowsFor(keyMissing, configGaps, backup);
    const s = {
      llm: { answers_possible: true, fallback: backup ? { provider: 'openai' } : null,
        primary: { provider: 'openai', key_set: !keyMissing, model_set: !configGaps, missing: configGaps ? ['model'] : [] } },
      screens: { site: { data: { dismissed: dismissed.map((kind) => ({ kind })) } } }, sites: [], current: null,
    };
    const standing = rows.filter((k) => !dismissed.includes(k));
    assert.equal(navDot(s, 'provider'), standing.length ? 'dot' : '', JSON.stringify({ keyMissing, configGaps, backup, dismissed, rows }));
    assert.equal(providerGap(s), standing[0] ?? null);
  }));
});

test('the server rows and the console dot read the one provider-gap rule', () => {
  for (const f of ['../src/sites/attention.js', '../ui/console/shell/readouts.js']) {
    assert.match(readFileSync(new URL(f, import.meta.url), 'utf8'), /providerGaps\(/, f);
  }
});

test('property: from one configuration, the Overview rows and the sidebar dot agree, whatever the provider is called', async () => {
  const { readConfig } = await import('../../core/src/config.js');
  const { planLlm } = await import('../../core/src/llm-config.js');
  const { llmStatusView } = await import('../src/services/llm-view.js');
  const provider = fc.constantFrom('', 'anthropic', 'openai', 'deepseek', 'compat', 'cloudflare', 'bogus', 'OPENAI');
  fc.assert(fc.property(provider, fc.boolean(), fc.boolean(), (name, key, model) => {
    const env = { ...(name ? { LLM_PROVIDER: name } : {}), ...(key ? { LLM_API_KEY: 'k'.repeat(20) } : {}), ...(model ? { LLM_MODEL: 'm' } : {}) };
    const r = readConfig(env);
    const config = r.config ?? r;
    const plan = planLlm(config, name || null);
    const rows = attentionRows({
      site: { enabled: true }, weekTurns: [], totalTurns: 1, overrides: [], readable: 0, limit: 10,
      plan, spent: null, turnstile: null, origin: 'https://er.kiwina.ai', covered: () => false,
    }).filter((x) => KINDS.has(x.kind)).map((x) => x.kind);
    const view = llmStatusView({ plan, status: { snapshot: () => ({}) } }, config, env);
    const s = { llm: { answers_possible: true, ...view }, screens: { site: { data: { dismissed: [] } } }, sites: [], current: null };
    assert.equal(providerGap(s), rows[0] ?? null, JSON.stringify({ env, rows, primary: view.primary }));
  }));
});
