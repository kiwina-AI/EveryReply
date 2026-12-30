// Nothing the Try feature records about an address carries a user name, a
// password, a path, a query or a fragment: only the part that names a host is
// written to the log a staff member reads. Every recorded event that carries a
// host is found by searching the Try sources, so a record added later joins the
// subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import fc from 'fast-check';
import { runBuildGate } from '../src/try/gate.js';
import { effectiveLimits } from '../src/try/limits.js';
import { tryStore, tryConfig } from './helpers/try-store.js';

const SRC = new URL('../src/try/', import.meta.url);
const FILES = readdirSync(SRC).filter((n) => n.endsWith('.js'));

// The maker of a host for the log, and the values this case drives through
// the gate. A record carrying anything else fails the scan.
/** The value written at an index, read to the comma that ends it. @param {string} text @param {number} at */
function valueAt(text, at) {
  let depth = 0;
  let i = at;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '{' || ch === '[') depth += 1;
    else if (ch === ')' || ch === '}' || ch === ']') { if (depth === 0) break; depth -= 1; }
    else if (ch === ',' && depth === 0) break;
  }
  return text.slice(at, i).trim();
}

const HOST_VALUES = {
  'display': 'the host the one maker of a display host answers',
  'display || host': 'the host the one maker answers, or the host the checked address gave',
  'cutText(named, HOST_LOG_MAX)': 'the part of a refused address that names a host, driven below over generated credentials',
};

test('every recorded event carries a host made for the log, and nothing else', () => {
  const found = [];
  for (const name of FILES) {
    const text = readFileSync(new URL(name, SRC), 'utf8');
    // The argument of every recorded event, read by balancing the brackets from the call.
    for (const call of text.matchAll(/recordTryEvent\(/g)) {
      let depth = 0;
      let at = call.index + 'recordTryEvent'.length;
      const start = at;
      do {
        const ch = text[at];
        if (ch === '(' || ch === '{' || ch === '[') depth += 1;
        else if (ch === ')' || ch === '}' || ch === ']') depth -= 1;
        at += 1;
      } while (depth > 0 && at < text.length);
      const args = text.slice(start, at);
      for (const m of args.matchAll(/host:\s*/g)) found.push({ name, value: valueAt(args, m.index + m[0].length) });
    }
  }
  assert.ok(found.length >= 3, `recorded hosts found: ${found.map((f) => f.value).join(' | ')}`);
  const stray = found.filter((f) => !(f.value in HOST_VALUES) && f.value !== "''");
  assert.deepEqual(stray.map((f) => `${f.name}: ${f.value}`), [], 'an event records a value this case does not place');
});

async function gate(fx, siteUrl) {
  const config = tryConfig({});
  const deps = {
    store: fx.store, config, limits: effectiveLimits(config, await fx.store.getSettings()), secret: 's3cret',
    now: fx.clock.now, siteverify: async () => new Response(JSON.stringify({ success: true, action: 'try', hostname: 'try.example.com' }), { status: 200, headers: { 'content-type': 'application/json' } }),
  };
  return runBuildGate({ origin: null, body: { site_url: siteUrl }, clientAddress: '203.0.113.7' }, deps);
}

const REFUSED = (user, pass, host, tail) => `ftp://${user}:${pass}@${host}${tail}`;

test('a refused address is logged by the part that names a host alone', async () => {
  const fx = await tryStore();
  try {
    const r = await gate(fx, REFUSED('bakerowner', 'Sourdough-7', 'www.bakery.example', '/private/orders?token=abcd#top'));
    assert.equal(r.answer.body.code, 'invalid_url');
    const log = await fx.store.listTryLog(new Date(0));
    assert.equal(log.length, 1, 'nothing was recorded');
    assert.equal(log[0].host, 'www.bakery.example');
  } finally { await fx.close(); }
});

test('property: no user name, password, path, query or fragment of a refused address reaches the log', async () => {
  const word = fc.stringMatching(/^[A-Za-z0-9_.~-]{6,24}$/);
  const inputs = fc.tuple(word, word, fc.constantFrom('www.bakery.example', 'sh op.example', 'bakery.example:99999'), fc.constantFrom('', '/menu', '/private/orders?token=abcd', '/a#top', '?q=1'));
  const samples = fc.sample(inputs, 60);
  const fx = await tryStore();
  try {
    let recorded = 0;
    for (const [user, pass, host, tail] of samples) {
      const entered = REFUSED(user, pass, host, tail);
      const r = await gate(fx, entered);
      if (r.answer?.body?.code !== 'invalid_url') continue; // an address this check accepts is built, not logged
      if (host.includes(user) || host.includes(pass)) continue; // a credential the host itself spells cannot be told apart in the log
      const log = await fx.store.listTryLog(new Date(0));
      const last = log[log.length - 1];
      assert.ok(last, `nothing recorded for ${entered}`);
      recorded += 1;
      const written = String(last.host);
      assert.equal(written.includes(user), false, `the user name reached the log for ${entered}`);
      assert.equal(written.includes(pass), false, `the password reached the log for ${entered}`);
      for (const ch of ['@', '/', '?', '#']) assert.equal(written.includes(ch), false, `${ch} reached the log for ${entered}`);
      assert.equal(written.startsWith('ftp'), false, `the scheme reached the log for ${entered}`);
      if (tail) assert.equal(written.includes(tail.replace(/^[/?#]/, '')), false, `the path or query reached the log for ${entered}`);
    }
    assert.ok(recorded >= 40, `${recorded} refused addresses were recorded`);
  } finally { await fx.close(); }
});

test('an ordinary refused address is still logged, and an address with no host records nothing', async () => {
  const fx = await tryStore();
  try {
    await gate(fx, 'ftp://www.bakery.example/menu');
    const first = await fx.store.listTryLog(new Date(0));
    assert.equal(first.length, 1);
    assert.equal(first[0].host, 'www.bakery.example');
    await gate(fx, '   ');
    const after = await fx.store.listTryLog(new Date(0));
    assert.equal(after.length, 1, 'a blank address was recorded');
  } finally { await fx.close(); }
});
