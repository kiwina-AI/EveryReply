// A destination label names a service only for that service's own hosts: no
// host that merely holds the service's name in it is ever labelled. The hosts
// are taken from the labelling rule's own source, so a destination added later
// joins the subjects on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { destinationLabel } from '../src/action-links.js';

const SOURCE = readFileSync(new URL('../src/action-links.js', import.meta.url), 'utf8');
const RULE = SOURCE.slice(SOURCE.indexOf('function destinationKey'));
const PATHS = ['/', '/maps', '/maps/place/the-bakery', '/thebakery', '/?q=the+bakery'];

/** Every host the labelling rule names, by search: a quoted host and the hosts of its one pattern. */
function hosts() {
  const quoted = [...RULE.matchAll(/'([a-z0-9.-]+\.[a-z]{2,})'/g)].map((m) => m[1]);
  const patterned = /google/.test(RULE) ? ['google.com', 'maps.google.com', ['google', 'co', 'uk'].join('.')] : [];
  return [...new Set([...quoted, ...patterned])].sort();
}

/** The label a host takes, over every path this case tries, or ''. @param {string} host */
function labelOf(host) {
  for (const path of PATHS) {
    const l = destinationLabel(new URL(`https://${host}${path}`));
    if (l) return l;
  }
  return '';
}

test('every host the labelling rule names is labelled', () => {
  const found = hosts();
  assert.ok(found.length >= 10, `hosts found: ${found.join(', ')}`);
  for (const host of found) assert.notEqual(labelOf(host), '', `${host} is named by the rule and takes no label`);
});

test('property: a host that merely holds a named host inside it is never labelled', () => {
  const word = fc.stringMatching(/^[a-z]{3,10}$/);
  let tried = 0;
  fc.assert(fc.property(fc.constantFrom(...hosts()), word, fc.integer({ min: 0, max: 4 }), (host, word2, shape) => {
    const impostor = [
      `${host}.${word2}.example`,
      `${word2}-${host.replace(/\./g, '-')}.example`,
      `${host.replace(/\./g, '')}.${word2}.example`,
      `${word2}${host}`,
      `${host}.${word2}`,
    ][shape];
    tried += 1;
    assert.equal(labelOf(impostor), '', `${impostor} was labelled as ${host}`);
  }), { numRuns: 500 });
  assert.ok(tried >= 500, `${tried} look-alike hosts driven`);
});

test('a named host keeps its label with the www prefix, and loses it on another path', () => {
  for (const host of hosts()) {
    assert.equal(labelOf(`www.${host}`), labelOf(host), `www.${host}`);
  }
  assert.equal(destinationLabel(new URL('https://google.com/search?q=bread')), '', 'the search path is labelled as a map');
  assert.equal(destinationLabel(new URL('https://goo.gl/thebakery')), '', 'a short link that is not a map is labelled as one');
});

test('an ordinary website takes no label', () => {
  for (const u of ['https://www.bakery.example/', 'https://www.bakery.example/maps', 'https://order.example.com/bakery']) {
    assert.equal(destinationLabel(new URL(u)), '', u);
  }
});
