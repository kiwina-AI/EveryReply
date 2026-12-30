// A credential inside the text of a failure never reaches the log, whichever
// field the failure is logged under and whoever wrote the log line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { LOG_SERIALIZERS } from '../src/http/log-scrub.js';

const KEY = 'sk-ant-' + 'a1B2c3D4e5F6g7H8i9J0kLmNoPqR';

test('every failure field is scrubbed on its way to the log', async () => {
  const lines = [];
  const stream = new Writable({ write(c, _e, cb) { lines.push(String(c)); cb(); } });
  const app = Fastify({ logger: { level: 'info', serializers: LOG_SERIALIZERS, stream } });
  const err = new Error(`upstream refused https://api.example/v1?key=${KEY}`);
  for (const field of ['err', 'error', 'message', 'cause']) {
    app.log.warn({ [field]: err }, 'failed');
    app.log.warn({ [field]: err.message }, 'failed');
    app.log.warn({ [field]: { message: err.message } }, 'failed');
  }
  await app.close();
  assert.ok(lines.length === 12);
  for (const l of lines) assert.ok(!l.includes(KEY.slice(7)), l);
  assert.ok(lines.some((l) => l.includes('upstream refused')), 'the failure itself is still logged');
});

test('the server logger is built with the scrubbing serializers', async () => {
  const src = await readFile(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(src, /const logger = \{[^}]*serializers: LOG_SERIALIZERS/);
});
