// The settings file writer (one function for every route that writes it) and
// the AI provider form's save, including the platform fingerprint record and
// its reconciliation at start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, stat, chmod, symlink, mkdir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import fc from 'fast-check';
import { readSettingsFile, writeSettingsFile, settingsFilePath } from '../src/config/settings-file.js';
import { fingerprint, readOver } from '../src/services/llm-env.js';
import { systemApp, as, tempDir } from './helpers/system-app.js';

const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

test('a value reads back byte-identical, or the whole write is refused', async () => {
  const dir = await tempDir();
  const f = join(dir, 'a.env');
  await fc.assert(fc.asyncProperty(fc.string({ maxLength: 40 }), async (v) => {
    await writeFile(f, 'KEEP=1\n');
    const w = await writeSettingsFile(f, { ONE: 'plain', TWO: v });
    const text = await readFile(f, 'utf8');
    if (!w.ok) {
      assert.equal(w.code, 'refused');
      assert.equal(text, 'KEEP=1\n', 'a refused write changes nothing');
      return;
    }
    const r = await readSettingsFile(f);
    assert.ok(r.ok);
    assert.equal(r.values.get('TWO'), v);
    assert.equal(r.values.get('ONE'), 'plain');
    assert.equal(r.values.get('KEEP'), '1');
  }), { numRuns: 300 });
  for (const v of ['a\\nb', 'x y #z', `q'"`, '$HOME', 'back\\slash']) {
    assert.ok((await writeSettingsFile(f, { V: v })).ok, v);
    assert.equal((await readSettingsFile(f)).values.get('V'), v);
  }
  assert.equal((await writeSettingsFile(f, { V: `a'b"c\`d` })).code, 'refused');
  assert.equal((await writeSettingsFile(f, { V: 'a\nb' })).code, 'refused');
});

test('every line for a name is replaced, comments and placeholders kept in place', async () => {
  const dir = await tempDir();
  const f = join(dir, 'b.env');
  await writeFile(f, '# top\nPUBLIC_URL=http://one.example.com\nexport PUBLIC_URL=http://two.example.com\n#  LLM_MODEL=\nOTHER=x');
  assert.ok((await writeSettingsFile(f, { PUBLIC_URL: 'https://three.example.com', LLM_MODEL: 'm', NEW: 'n' })).ok);
  assert.equal(await readFile(f, 'utf8'), '# top\nPUBLIC_URL=https://three.example.com\nLLM_MODEL=m\nOTHER=x\nNEW=n\n');
});

test('a new file is 0600, an existing file is left readable by its owner alone, a link is written through', async () => {
  const dir = await tempDir();
  const f = join(dir, 'new.env');
  assert.ok((await writeSettingsFile(f, { A: '1' })).ok);
  assert.equal((await stat(f)).mode & 0o777, 0o600);
  for (const mode of [0o640, 0o644, 0o666, 0o700, 0o604]) {
    await chmod(f, mode);
    assert.ok((await writeSettingsFile(f, { A: String(mode) })).ok);
    assert.equal((await stat(f)).mode & 0o777, mode & 0o700, mode.toString(8));
    // A save that changes nothing leaves the file readable by its owner alone all the same.
    await chmod(f, mode);
    assert.ok((await writeSettingsFile(f, { A: String(mode) })).ok);
    assert.equal((await stat(f)).mode & 0o777, mode & 0o700, `unchanged save, ${mode.toString(8)}`);
  }
  await mkdir(join(dir, 'real'));
  const target = join(dir, 'real', 'target.env');
  await writeFile(target, 'A=1\n');
  const link = join(dir, 'link.env');
  await symlink(target, link);
  assert.ok((await writeSettingsFile(link, { A: '3' })).ok);
  assert.ok((await lstat(link)).isSymbolicLink(), 'the link stays a link');
  assert.equal(await readFile(target, 'utf8'), 'A=3\n');
});

test('a settings file written in place, its folder closed to writing, is left readable by its owner alone', { skip: isRoot ? 'root writes any folder' : false }, async () => {
  const dir = await tempDir();
  const sub = join(dir, 'mounted');
  await mkdir(sub);
  const f = join(sub, 'settings.env');
  await writeFile(f, 'A=1\n');
  await chmod(f, 0o644);
  await chmod(sub, 0o500);
  try {
    assert.ok((await writeSettingsFile(f, { A: '2' })).ok);
    assert.equal(await readFile(f, 'utf8'), 'A=2\n');
    assert.equal((await stat(f)).mode & 0o777, 0o600);
  } finally { await chmod(sub, 0o700); }
});

test('a read-only settings file is refused and left unchanged', { skip: isRoot ? 'root writes any file' : false }, async () => {
  const dir = await tempDir();
  const f = join(dir, 'ro.env');
  await writeFile(f, 'A=1\n');
  await chmod(f, 0o400);
  const w = await writeSettingsFile(f, { A: '2' });
  assert.equal(w.ok, false);
  assert.equal(await readFile(f, 'utf8'), 'A=1\n');
  assert.equal((await writeSettingsFile('', { A: '2' })).code, 'no_file');
});

const save = (a, body) => a.inject({ method: 'POST', url: '/api/llm/config', headers: as(a, 'session'), payload: body });
const openai = (extra = {}) => ({ provider: 'openai', model: 'model-a', base_url: '', cf_account_id: '', api_key: '', keep_key: true, ...extra });

test('an installation started with no ENV_FILE saves a provider, a model and a key that survive a restart', async () => {
  const dir = await tempDir();
  // The platform names a provider and a key and no model, as a hosted installation's configuration does.
  const env = { LLM_PROVIDER: 'openai', LLM_API_KEY: 'sk-platform-000000' };
  const a = await systemApp({ dir, env });
  try {
    assert.equal((await a.inject({ url: '/api/llm/config', headers: as(a, 'read') })).json().writable, true, 'the provider form is offered');
    const r = await save(a, { primary: { provider: 'anthropic', model: 'model-a', api_key: 'sk-example-000000' }, backup: { enabled: false } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal((await stat(join(dir, '.env'))).mode & 0o777, 0o600, 'the settings file is the owner\'s alone');
  } finally { await a.app.close(); await a.store.close(); }
  const again = await systemApp({ dir, env, signIn: false });
  try {
    assert.equal(again.ctx.env.LLM_PROVIDER, 'anthropic');
    assert.equal(again.ctx.env.LLM_MODEL, 'model-a');
    assert.equal(again.ctx.env.LLM_API_KEY, 'sk-example-000000', 'the key saved in the console wins over the platform key');
  } finally { await again.close(); }
});

test('the settings file is the one ENV_FILE names, else .env beside the JSON store', () => {
  assert.equal(settingsFilePath({ ENV_FILE: ' /config/.env ', JSON_STORE_PATH: '/data/everyreply.json' }), '/config/.env');
  assert.equal(settingsFilePath({ JSON_STORE_PATH: '/data/everyreply.json' }), '/data/.env');
  assert.equal(settingsFilePath({ ENV_FILE: '  ', JSON_STORE_PATH: '' }), join('data', '.env'));
  assert.equal(settingsFilePath({}), join('data', '.env'));
});

test('the provider form saves changed names only, records fingerprints, and keeps a key only for its provider', async () => {
  const dir = await tempDir();
  const f = join(dir, 'settings.env');
  await writeFile(f, '# AI provider\n# LLM_PROVIDER=\n');
  const a = await systemApp({ dir, env: { ENV_FILE: f, LLM_MODEL: 'platform-model' } });
  try {
    const first = await save(a, { primary: openai({ api_key: 'sk-example-000001' }), backup: { enabled: false } });
    assert.equal(first.statusCode, 200, first.body);
    const body = first.json();
    assert.equal(body.primary.provider, 'openai');
    assert.equal(body.primary.key_set, true);
    assert.equal(body.pending, true, 'the save takes effect at the next start');
    assert.equal(body.running.provider, '');
    assert.ok(!JSON.stringify(body).includes('sk-example'), 'no key value leaves the server');
    const text = await readFile(f, 'utf8');
    assert.match(text, /^LLM_PROVIDER=openai$/m);
    assert.match(text, /^LLM_MODEL=model-a$/m);
    const over = readOver((await a.store.getSettings()).llm_env_over);
    assert.equal(over.get('LLM_MODEL'), await fingerprint('platform-model'));
    assert.equal(over.get('LLM_PROVIDER'), await fingerprint(undefined));

    const again = await save(a, { primary: openai(), backup: { enabled: false } });
    assert.equal(again.statusCode, 200);
    assert.equal(await readFile(f, 'utf8'), text, 'a repeated save leaves a stable file');

    const switched = await save(a, { primary: { provider: 'anthropic', model: 'model-b', keep_key: true }, backup: { enabled: false } });
    assert.equal(switched.statusCode, 400, 'the stored key never follows a provider change');
    assert.deepEqual(switched.json().errors, [{ side: 'primary', field: 'apiKey', message: 'An API key is required for this cloud provider.' }]);

    assert.equal((await save(a, { primary: { provider: 'compat', model: 'm', base_url: 'http://llm.example.com/v1', api_key: 'sk-compat-000001' } })).statusCode, 200);
    const moved = await save(a, { primary: { provider: 'compat', model: 'm', base_url: 'http://other.example.com/v1', keep_key: true } });
    assert.equal(moved.statusCode, 200);
    assert.equal((await readSettingsFile(f)).values.get('LLM_API_KEY'), '', 'a stored key is never sent to another server');
  } finally { await a.close(); }
});

test('a disabled backup, or one whose key is removed while CF_API_TOKEN stands in, blanks the five backup names', async () => {
  const dir = await tempDir();
  const f = join(dir, 'settings.env');
  await writeFile(f, 'LLM_PROVIDER=openai\nLLM_MODEL=m\nLLM_API_KEY=sk-example-000002\n');
  const a = await systemApp({ dir, env: { ENV_FILE: f, CF_API_TOKEN: 'cf-token-example' } });
  try {
    const backup = { provider: 'cloudflare', model: 'b', cf_account_id: 'acct', api_key: 'bk-example-000001' };
    assert.equal((await save(a, { primary: openai(), backup })).statusCode, 200);
    assert.match(await readFile(f, 'utf8'), /^LLM_FALLBACK_PROVIDER=cloudflare$/m);
    const removed = await save(a, { primary: openai(), backup: { ...backup, api_key: '', keep_key: false } });
    assert.equal(removed.statusCode, 200, removed.body);
    const values = (await readSettingsFile(f)).values;
    for (const n of ['PROVIDER', 'MODEL', 'API_KEY', 'BASE_URL', 'CF_ACCOUNT_ID']) assert.equal(values.get(`LLM_FALLBACK_${n}`) ?? '', '', n);
    assert.equal(values.get('LLM_FALLBACK_PROVIDER'), '');
    const v = (await a.inject({ url: '/api/llm/config', headers: as(a, 'read') })).json();
    assert.equal(v.backup.enabled, false);
  } finally { await a.close(); }
});

test('the provider form answers 500 and changes nothing when the file cannot be written', { skip: isRoot ? 'root writes any file' : false }, async () => {
  const dir = await tempDir();
  const f = join(dir, 'settings.env');
  await writeFile(f, 'LLM_PROVIDER=openai\n');
  await chmod(f, 0o400);
  const a = await systemApp({ dir, env: { ENV_FILE: f } });
  try {
    const r = await save(a, { primary: openai({ api_key: 'sk-example-000003' }) });
    assert.equal(r.statusCode, 500);
    assert.deepEqual(r.json(), { error: 'The settings could not be saved to the .env file' });
    assert.equal(await readFile(f, 'utf8'), 'LLM_PROVIDER=openai\n');
    assert.equal((await a.store.getSettings()).llm_env_over, undefined);
  } finally { await a.close(); }
});

test('an unreadable settings file reports the running values as the next start', async () => {
  const dir = await tempDir();
  const f = join(dir, 'is-a-directory');
  await mkdir(f);
  const a = await systemApp({ dir, env: { ENV_FILE: f, LLM_PROVIDER: 'openai', LLM_MODEL: 'run' } });
  try {
    const v = (await a.inject({ url: '/api/llm/config', headers: as(a, 'read') })).json();
    assert.deepEqual(v.primary, v.running);
    assert.equal(v.pending, false);
    assert.equal((await save(a, { primary: openai({ api_key: 'sk-example-000004' }) })).statusCode, 500);
  } finally { await a.close(); }
});

test('a platform value changed after the save wins at start, and is recorded only once the file holds it', async () => {
  const dir = await tempDir();
  const f = join(dir, 'settings.env');
  await writeFile(f, '');
  const one = await systemApp({ dir, env: { ENV_FILE: f, LLM_MODEL: 'platform-1' } });
  let cookieStore;
  try {
    assert.equal((await save(one, { primary: openai({ model: 'console-model', api_key: 'sk-example-000005' }) })).statusCode, 200);
    cookieStore = await one.store.getSettings();
  } finally { await one.app.close(); await one.store.close(); }

  const same = await systemApp({ dir, signIn: false, env: { ENV_FILE: f, LLM_MODEL: 'platform-1' } });
  try {
    assert.deepEqual(same.reconciled, []);
    assert.equal(same.ctx.env.LLM_MODEL, 'console-model', 'unchanged platform: the file wins');
  } finally { await same.app.close(); await same.store.close(); }

  if (!isRoot) {
    await chmod(f, 0o400);
    const ro = await systemApp({ dir, signIn: false, env: { ENV_FILE: f, LLM_MODEL: 'platform-2' } });
    try {
      assert.equal(ro.ctx.env.LLM_MODEL, 'platform-2', 'the platform value is applied');
      assert.equal((await ro.store.getSettings()).llm_env_over, cookieStore.llm_env_over, 'a failed write leaves the record');
    } finally { await ro.app.close(); await ro.store.close(); }
    await chmod(f, 0o600);
  }

  const changed = await systemApp({ dir, signIn: false, env: { ENV_FILE: f, LLM_MODEL: 'platform-2' } });
  try {
    assert.deepEqual(changed.reconciled, ['LLM_MODEL']);
    assert.equal(changed.ctx.env.LLM_MODEL, 'platform-2');
    assert.match(await readFile(f, 'utf8'), /^LLM_MODEL=platform-2$/m);
    assert.equal(readOver((await changed.store.getSettings()).llm_env_over).get('LLM_MODEL'), await fingerprint('platform-2'));
    assert.equal(changed.ctx.config.LLM_MODEL, 'platform-2');
  } finally { await changed.close(); }
});
