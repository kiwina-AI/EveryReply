// Every public file a visitor's page loads is counted per IP address like every
// other public route: past the limit, one IP address is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerApp } from './helpers/answer-app.js';
import { BUCKETS } from '../src/http/ratelimit.js';

test('the script, frame, bubble image and attachments of a site are refused to one IP address past the limit', async () => {
  const a = await answerApp({ allRoutes: true, env: { RATE_LIMIT_WIDGET: '3' } });
  try {
    const id = a.site.id;
    const paths = [`/widget.js?tenant=${id}`, `/widget/frame?tenant=${id}`, `/api/tenants/${id}/bubble.png`, `/api/tenants/${id}/answer-files/00000000-0000-4000-8000-000000000000`];
    const bucket = BUCKETS.find((b) => b.name === 'widget');
    for (const p of paths) assert.ok(bucket?.match(p.split('?')[0]), p);
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await a.inject({ method: 'GET', url: paths[i % paths.length], remoteAddress: '203.0.113.9' })).statusCode);
    assert.deepEqual(codes.slice(3), [429, 429], codes.join(','));
    assert.notEqual((await a.inject({ method: 'GET', url: paths[0], remoteAddress: '203.0.113.10' })).statusCode, 429, 'another IP address is not refused');
  } finally { await a.close(); }
});
