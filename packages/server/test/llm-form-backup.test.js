// The provider form's backup switch is on only for a backup the next start can use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formSide } from '../src/services/llm-view.js';
import './helpers/browser-modules.js';

const PRIMARY = { LLM_PROVIDER: 'openai', LLM_API_KEY: 'k', LLM_MODEL: 'm' };

test('a half-configured backup shows the switch off; a complete one shows it on; none shows it off', () => {
  assert.equal(formSide(PRIMARY, 'backup').enabled, false);
  assert.equal(formSide({ ...PRIMARY, LLM_FALLBACK_PROVIDER: 'cloudflare' }, 'backup').enabled, false);
  assert.equal(formSide({ ...PRIMARY, LLM_FALLBACK_PROVIDER: 'cloudflare', CF_ACCOUNT_ID: 'a' }, 'backup').enabled, false);
  assert.equal(formSide({ ...PRIMARY, LLM_FALLBACK_PROVIDER: 'cloudflare', CF_ACCOUNT_ID: 'a', CF_API_TOKEN: 't', LLM_FALLBACK_MODEL: '@cf/m' }, 'backup').enabled, true);
  assert.equal(formSide({ ...PRIMARY, LLM_FALLBACK_PROVIDER: 'anthropic', LLM_FALLBACK_API_KEY: 'k', LLM_FALLBACK_MODEL: 'c' }, 'backup').enabled, true);
});

test('a cloudflare backup served by CF_API_TOKEN saves with its key kept, and leaves its own key unset', async () => {
  const { planSave } = await import('../src/services/llm-form.js');
  const next = { ...PRIMARY, LLM_FALLBACK_PROVIDER: 'cloudflare', LLM_FALLBACK_MODEL: '@cf/m', CF_ACCOUNT_ID: 'a', CF_API_TOKEN: 't' };
  const side = { provider: 'cloudflare', model: '@cf/m2', base_url: '', cf_account_id: 'a', api_key: '', keep_key: true, enabled: true };
  const r = planSave({ primary: { provider: 'openai', model: 'm', base_url: '', cf_account_id: '', api_key: '', keep_key: true }, backup: side }, next);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.values.LLM_FALLBACK_MODEL, '@cf/m2');
  assert.ok(!('LLM_FALLBACK_API_KEY' in r.values) || r.values.LLM_FALLBACK_API_KEY === undefined, 'CF_API_TOKEN is never copied into the backup key');
});

test('the console and the server agree on when a key is needed, over every stored provider, sent provider, server, key kept and key typed', async () => {
  const { planSave } = await import('../src/services/llm-form.js');
  const { validateDraft } = await import('../ui/console/screens/provider-rules.js');
  const { draftFrom } = await import('../ui/console/screens/provider-rules.js');
  const { configView } = await import('../src/services/llm-view.js').then((m) => ({ configView: m.formSide }));
  const { t } = await import('../../core/src/strings.js');
  const PROV = ['openai', 'anthropic', 'cloudflare', 'compat'];
  const STORED = [
    { LLM_PROVIDER: 'openai', LLM_API_KEY: 'k', LLM_MODEL: 'm' },
    { LLM_PROVIDER: 'anthropic', LLM_API_KEY: 'k', LLM_MODEL: 'm' },
    { LLM_PROVIDER: 'compat', LLM_API_KEY: 'k', LLM_MODEL: 'm', LLM_BASE_URL: 'https://a.example/v1' },
    { LLM_PROVIDER: 'openai', LLM_MODEL: 'm' },
  ];
  let checked = 0;
  for (const next of STORED) {
    for (const provider of PROV) {
      for (const base_url of ['https://a.example/v1', 'https://b.example/v1']) {
        for (const [keep, key] of [[true, ''], [false, ''], [false, 'new-key'], [true, 'new-key']]) {
          const side = { provider, model: 'm', base_url: provider === 'compat' ? base_url : '', cf_account_id: provider === 'cloudflare' ? 'a' : '', api_key: key, keep_key: keep };
          const server = planSave({ primary: side }, next);
          const serverKey = !server.ok && server.errors.some((e) => e.field === 'apiKey');
          const draft = draftFrom({ primary: configView(next, 'primary'), backup: { enabled: false } });
          const d = { ...draft.primary, ...side };
          const client = validateDraft({ primary: d, backup: { enabled: false } }, PROV, t);
          assert.equal('primary.api_key' in client, serverKey, `stored ${JSON.stringify(next)}, sent ${JSON.stringify(side)}`);
          checked += 1;
        }
      }
    }
  }
  assert.ok(checked >= 100, `${checked}`);
});

test('saving the primary keeps a half-configured backup the operator left alone; switching a backup off clears it', async () => {
  const { planSave } = await import('../src/services/llm-form.js');
  const { llmConfigView } = await import('../src/services/llm-view.js');
  const { draftFrom, saveBody } = await import('../ui/console/screens/provider-rules.js');
  const half = { ...PRIMARY, LLM_FALLBACK_PROVIDER: 'anthropic', LLM_FALLBACK_MODEL: 'c' };
  const shown = draftFrom(llmConfigView({ writable: true, restartable: true, next: half, running: half }));
  assert.equal(shown.backup.enabled, false);
  const edited = JSON.parse(JSON.stringify(shown));
  edited.primary.model = 'm2';
  const kept = planSave(saveBody(edited, shown), half);
  assert.equal(kept.ok, true, JSON.stringify(kept.errors));
  assert.deepEqual(Object.keys(kept.values).filter((k) => k.startsWith('LLM_FALLBACK_')), []);
  const whole = { ...PRIMARY, LLM_FALLBACK_PROVIDER: 'anthropic', LLM_FALLBACK_API_KEY: 'k', LLM_FALLBACK_MODEL: 'c' };
  const on = draftFrom(llmConfigView({ writable: true, restartable: true, next: whole, running: whole }));
  const off = JSON.parse(JSON.stringify(on));
  off.backup.enabled = false;
  assert.equal(planSave(saveBody(off, on), whole).values.LLM_FALLBACK_PROVIDER, '');
});
