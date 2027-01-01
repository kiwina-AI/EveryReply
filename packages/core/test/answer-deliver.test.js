// deliverAnswer and its checks: links, phone numbers, emails, blank answers,
// citation, found and truncation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { deliverAnswer, ANSWER_TEXT_MAX } from '../src/answer.js';
import { renderAnswerHtml } from '../src/answer-links.js';
import { checkLinks, distanceWithin } from '../src/answer-linkcheck.js';
import { checkContacts, groundsIndex, phoneRuns } from '../src/answer-contacts.js';
import { timed, meetsBound } from './helpers/timing.js';

const PAGE = 'https://www.bakery.example/contact';
const BOOK = 'https://book.example.com/r/AbCdEfGhIjKlMnOpQrStUvWx';
const base = (over = {}) => ({
  allowed: [PAGE, BOOK], grounds: 'Call 020-7946-0123 or hello@bakery.example. Open 9.00-17.30.', citable: [PAGE],
  source: PAGE, found: true, notFound: 'NOT FOUND', cutOff: 'Ask me to continue.', ...over,
});

test('a link with a one-character slip is repaired to the supplied address', () => {
  const d = deliverAnswer(`[Book a table](${BOOK.slice(0, -1)}X)`, base());
  assert.equal(d.answer, `[Book a table](${BOOK})`);
  assert.deepEqual(d.trace.links_rewritten.map((r) => r.to), [BOOK]);
});

test('an invented link loses its address and keeps its label; a tie repairs nothing', () => {
  const d = deliverAnswer('[Secret](https://evil.example.net/x) here', base());
  assert.equal(d.answer, 'Secret here');
  assert.equal(d.trace.links_dropped, 1);
  const tie = checkLinks('https://a.example/ab', ['https://a.example/aa', 'https://a.example/bb']);
  assert.equal(tie.text, '');
});

test('a page that failed to read this turn is never linked', () => {
  const d = deliverAnswer(`See [contact](${PAGE}).`, base({ failed: [PAGE] }));
  assert.equal(d.answer, 'See contact.');
});

test('bare addresses: kept when allowed, removed with trailing punctuation kept, parentheses encoded', () => {
  const allowed = ['https://x.example/a_(b)'];
  assert.equal(checkLinks('Go to https://x.example/a_(b).', allowed).text, 'Go to https://x.example/a_%28b%29.');
  assert.equal(checkLinks('(see https://bad.example/z)', allowed).text, '(see )');
  assert.equal(checkLinks('![pic](x.example/a_(b))', allowed).text, '![pic](https://x.example/a_%28b%29)');
});

test('an earlier turn\'s source stays linkable (the caller adds it to allowed)', () => {
  const earlier = 'https://www.bakery.example/menu';
  assert.equal(deliverAnswer(`[Menu](${earlier})`, base({ allowed: [PAGE, earlier] })).answer, `[Menu](${earlier})`);
});

test('a regrouped number is rewritten to the page\'s form', () => {
  const d = deliverAnswer('Call 02079 460123.', base());
  assert.equal(d.answer, 'Call 020-7946-0123.');
  assert.deepEqual(d.trace.numbers_rewritten, [{ from: '02079 460123', to: '020-7946-0123' }]);
});

test('an invented phone number or email takes the whole answer with it', () => {
  for (const text of ['Call 020-7946-0888.', 'Write to boss@elsewhere.example.']) {
    const d = deliverAnswer(text, base());
    assert.equal(d.ok, false);
    assert.equal(d.answer, 'NOT FOUND');
    assert.equal(d.found, false);
    assert.deepEqual(d.sources, []);
    assert.equal(d.trace.contact_unverified, true);
  }
});

test('year and time ranges built of grounded numbers are not phone numbers; dates are not either', () => {
  const d = deliverAnswer('Open 9.00-17.30, renovated 2019-2023, reopened 2024-01-15.', base({ grounds: 'Open 9.00-17.30. 2019 and 2023.' }));
  assert.equal(d.ok, true);
  assert.equal(phoneRuns('2024-01-15').length, 0);
});

test('a number the visitor typed or the assistant gave earlier is grounded', () => {
  const d = deliverAnswer('Yes, 020-7946-0457 is our mobile.', base({ grounds: 'Visitor: is 020-7946-0457 yours?' }));
  assert.equal(d.ok, true);
});

test('a number inside a link address is not checked as a phone number', () => {
  const r = checkContacts(`[Book](${'https://book.example.com/r/0312345678'})`, groundsIndex(''));
  assert.deepEqual(r.unverifiedNumbers, []);
});

test('an answer blank after the checks is replaced by the not-found sentence', () => {
  const d = deliverAnswer('[x](https://evil.example.net) ', base({ allowed: [] }));
  assert.equal(d.answer, 'x');
  const blank = deliverAnswer('https://evil.example.net', base());
  assert.equal(blank.answer, 'NOT FOUND');
  assert.equal(blank.trace.blank_answer, true);
  assert.equal(blank.found, false);
});

test('citation: one source, only when it is a citable page exactly; the rejected value is recorded', () => {
  assert.deepEqual(deliverAnswer('Hi.', base()).sources, [PAGE]);
  const d = deliverAnswer('Hi.', base({ source: BOOK }));
  assert.deepEqual(d.sources, []);
  assert.equal(d.trace.cite_rejected, BOOK);
});

test('found is true when said or missing, false for salvaged prose that never said it', () => {
  assert.equal(deliverAnswer('Hi.', base({ found: undefined })).found, true);
  assert.equal(deliverAnswer('Hi.', base({ found: null, salvaged: true })).found, false);
  assert.equal(deliverAnswer('Hi.', base({ found: false })).found, false);
});

test('a cut-off answer, by stop reason or repair, carries the continue note', () => {
  for (const c of [{ reason: 'max_tokens' }, { reason: 'length' }, { reason: 'max_output_tokens' }, { truncated: true }]) {
    const d = deliverAnswer('Partial list', base(c));
    assert.equal(d.answer, 'Partial list\n\nAsk me to continue.');
    assert.equal(d.trace.truncated, true);
  }
});

test('property: no delivered answer links to an address outside the allowed set', () => {
  const allowed = [PAGE, BOOK];
  fc.assert(fc.property(fc.array(fc.oneof(fc.string(), fc.constantFrom('[', ']', '(', ')', 'https://', 'evil.example.net', PAGE, ' ')), { maxLength: 40 }), (parts) => {
    const d = deliverAnswer(parts.join(''), base({ allowed }));
    const urls = d.answer.match(/https?:\/\/[^\s()[\]"'<>]+/g) ?? [];
    return urls.every((u) => allowed.includes(u.replace(/[.,;:!?*_]+$/, "").replace(/%28/g, '(').replace(/%29/g, ')')));
  }), { numRuns: 300 });
});

test('property: edit distance bound is symmetric and exact for small strings', () => {
  fc.assert(fc.property(fc.string({ maxLength: 8 }), fc.string({ maxLength: 8 }), (a, b) => distanceWithin(a, b, 3) === distanceWithin(b, a, 3)));
});

test('property: contact checks are total and bounded on hostile text', () => {
  fc.assert(fc.property(fc.string({ maxLength: 400 }), (s) => {
    const r = checkContacts(s, groundsIndex(s));
    return r.unverifiedNumbers.length === 0 && r.unverifiedEmails.length === 0;
  }));
  const long = '1-'.repeat(50_000);
  assert.equal(meetsBound(() => { const ms = timed(() => checkContacts(long, groundsIndex(''))); return ms < 2000 ? '' : `${Math.round(ms)} ms`; }), '');
});

/** Plain edit distance over the whole table, the reference for the bounded one. */
function fullDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = cur;
  }
  return prev[b.length];
}

test('the bounded edit distance equals the full distance when within the bound, and is Infinity beyond it', () => {
  const s = fc.string({ maxLength: 12, unit: fc.constantFrom('a', 'b', 'c', '/') });
  fc.assert(fc.property(s, s, fc.integer({ min: 0, max: 4 }), (a, b, max) => {
    const d = fullDistance(a, b);
    assert.equal(distanceWithin(a, b, max), d <= max ? d : Infinity);
  }), { numRuns: 2000 });
});

test('repairing a long address against long allowed addresses takes time linear in its length', () => {
  const base = 'https://shop.example.com/' + 'a'.repeat(2000);
  const allowed = Array.from({ length: 60 }, (_, i) => base.slice(0, -3) + String(i).padStart(3, '0'));
  const links = Array.from({ length: 8 }, (_, i) => `[p${i}](${base.slice(0, -3)}zz${i})`).join(' ');
  assert.equal(meetsBound(() => { const ms = timed(() => checkLinks(links, allowed)); return ms < 1000 ? '' : `took ${Math.round(ms)} ms`; }), '');
});

test('an answer longer than the delivery limit is cut to the limit and counts as cut off', async () => {
  const { ANSWER_TEXT_MAX } = await import('../src/answer.js');
  const d = deliverAnswer('a'.repeat(ANSWER_TEXT_MAX * 4), { ...base(), cutOff: 'CUT' });
  assert.equal(d.ok, true);
  assert.ok(d.answer.length <= ANSWER_TEXT_MAX, String(d.answer.length));
  assert.ok(d.answer.endsWith('CUT'));
  assert.equal(d.trace.truncated, true);
  assert.equal(deliverAnswer('short', base()).trace.truncated, false);
});

test('a contact is grounded only as a whole address in the page text: never as part of a longer address, never from a web address', () => {
  const idx = groundsIndex('Write to superboss@bakery.example or see https://bakery.example/02079460123 and [mail](mailto:hello@bakery.example)');
  assert.deepEqual(checkContacts('Write to boss@bakery.example', idx).unverifiedEmails, ['boss@bakery.example']);
  assert.deepEqual(checkContacts('Write to superboss@bakery.example', idx).unverifiedEmails, []);
  assert.deepEqual(checkContacts('Write to hello@bakery.example', idx).unverifiedEmails, [], 'an address in a mailto link is grounded');
  assert.ok(checkContacts('Call 020-7946-0123', idx).unverifiedNumbers.length > 0, 'digits found only inside a web address ground nothing');
  assert.deepEqual(checkContacts('Call 020-7946-0123', groundsIndex('Phone: 020-7946-0123')).unverifiedNumbers, []);
  const inWeb = groundsIndex('See https://bakery.example/team/chef@bakery.example/profile');
  assert.deepEqual(checkContacts('Write to chef@bakery.example', inWeb).unverifiedEmails, ['chef@bakery.example'], 'an address found only inside a web address grounds nothing');
  assert.deepEqual(checkContacts('See https://bakery.example/team/chef@bakery.example/profile for the team.', groundsIndex('')).unverifiedEmails, [], 'an address inside a web address of the answer is part of that address');
  assert.deepEqual(checkContacts('Write to [us](mailto:boss@elsewhere.example)', groundsIndex('')).unverifiedEmails, ['boss@elsewhere.example'], 'a mail link is still a contact');
});

test('an answer whose links lengthen it past the limit is still delivered within the limit', async () => {
  const { ANSWER_TEXT_MAX } = await import('../src/answer.js');
  // Characters a link address encodes three times over, inside an allowed address.
  const url = `${base().allowed[0]}?q=${'"'.repeat(ANSWER_TEXT_MAX / 4)}`;
  const d = deliverAnswer(`See ${url} now. ${'x'.repeat(ANSWER_TEXT_MAX / 2)}`, { ...base(), allowed: [...base().allowed, url], cutOff: 'CUT' });
  assert.ok(d.answer.length <= ANSWER_TEXT_MAX, String(d.answer.length));
});

test('near-miss links are repaired a bounded number of times per answer; exact links are always kept', async () => {
  const { checkLinks, REPAIR_ATTEMPTS_MAX } = await import('../src/answer-linkcheck.js');
  const allowed = new Set(Array.from({ length: 2000 }, (_, i) => `https://www.bakery.example/page-${i}`));
  const near = Array.from({ length: 1000 }, (_, i) => `https://www.bakery.example/pag-${i}`).join(' ');
  const exact = 'https://www.bakery.example/page-7';
  let r = null;
  assert.equal(meetsBound(() => { const ms = timed(() => { r = checkLinks(`${near} ${exact}`, allowed); }); return ms < 2000 ? '' : `${Math.round(ms)} ms`; }), '');
  const text = typeof r === 'string' ? r : r.text;
  assert.ok(text.includes(exact), 'the exact link was kept');
  assert.ok(REPAIR_ATTEMPTS_MAX <= 64);
});

test('property: an invented phone number is caught in any script, in fullwidth forms and with invisible characters between its digits', async () => {
  const fc = (await import('fast-check')).default;
  const SCRIPTS = [0x30, 0x660, 0x6f0, 0x966, 0x9e6, 0xff10];
  const idx = groundsIndex('Phone: 020-7946-0123');
  fc.assert(fc.property(fc.constantFrom(...SCRIPTS), fc.constantFrom('', '​', '⁠', '­'), fc.stringMatching(/^[1-9]\d{6}$/), (zero, gap, digits) => {
    fc.pre(digits !== '9460123');
    const write = (ds) => [...ds].map((d) => String.fromCodePoint(zero + Number(d))).join(gap);
    const invented = `Call ${write('03')}-${write(digits.slice(0, 3))}-${write(digits.slice(3))} today.`;
    assert.ok(checkContacts(invented, idx).unverifiedNumbers.length > 0, JSON.stringify(invented));
    const grounded = `Call ${write('020')}-${write('7946')}-${write('0123')} today.`;
    assert.deepEqual(checkContacts(grounded, idx).unverifiedNumbers, [], JSON.stringify(grounded));
  }), { numRuns: 300 });
});

test('property: the renderer links no address that carries a user name or password', async () => {
  const fc = (await import('fast-check')).default;
  const { safeHttpUrl } = await import('../src/answer-links.js');
  fc.assert(fc.property(fc.webUrl({ withQueryParameters: true }), fc.stringMatching(/^[a-z]{1,6}$/), fc.option(fc.stringMatching(/^[a-z0-9]{1,6}$/)), (url, user, pass) => {
    const u = new URL(url);
    u.username = user;
    if (pass) u.password = pass;
    assert.equal(safeHttpUrl(u.href), null, u.href);
  }), { numRuns: 200 });
});

test('reading digits of any script costs time linear in the text', async () => {
  const { foldContacts } = await import('../src/answer-contacts.js');
  const long = '٣'.repeat(200_000);
  assert.equal(foldContacts(long), '3'.repeat(200_000));
  assert.equal(meetsBound(() => { const ms = timed(() => foldContacts(long)); return ms < 2000 ? '' : `${Math.round(ms)} ms`; }), '');
});


test('an answer cut at the limit is delivered within the limit with its cut-off note', async () => {
  const { ANSWER_TEXT_MAX } = await import('../src/answer.js');
  const note = 'Ask me to continue, and I will say the rest.';
  const d = deliverAnswer('word '.repeat(ANSWER_TEXT_MAX), { ...base(), cutOff: note });
  assert.ok(d.answer.length <= ANSWER_TEXT_MAX, String(d.answer.length));
  assert.ok(d.answer.endsWith(note), 'the note is kept');
});

test('the home address of a site is its root, whatever path, query or fragment the site address carries', async () => {
  const { homeUrl } = await import('../src/scope.js');
  for (const u of ['https://www.bakery.example/?a=1', 'https://www.bakery.example/menu?x#y', 'https://www.bakery.example/#top', 'https://www.bakery.example']) {
    assert.equal(homeUrl(u), 'https://www.bakery.example/', u);
  }
});

test('property: an invented number is caught whatever stands against it, a label colon included; times and ports are not numbers', async () => {
  const fc = (await import('fast-check')).default;
  const idx = groundsIndex('Phone: 020-7946-0123. Open 9:00 to 17:30.');
  fc.assert(fc.property(fc.constantFrom('', ' ', ':', ': ', '(', '"', 'טלפון:'), fc.constantFrom('', '.', ':', ',', ')', ': now'), fc.stringMatching(/^[1-9]\d{6}$/), (before, after, digits) => {
    fc.pre(digits !== '9460123');
    const out = checkContacts(`Phone${before}03-${digits.slice(0, 3)}-${digits.slice(3)}${after}`, idx).unverifiedNumbers;
    assert.ok(out.length > 0, `${before}|${after}`);
  }), { numRuns: 300 });
  assert.deepEqual(checkContacts('Open 9:00 to 17:30, at shop.example:8080', idx).unverifiedNumbers, []);
});

test('a number whose dash-joined groups each stand somewhere in the grounds is not a range: it is checked as a telephone number', () => {
  const idx = groundsIndex('Prices from 03 to 999 shekels, 020 to 7946 for cakes; 8888 and 0888 loaves sold; area code 555.');
  for (const run of ['020-7946-0888', '020.7946.0888', '020 - 7946 - 0888', '999.8888-03.555.1']) {
    assert.deepEqual(checkContacts(`Call ${run} today.`, idx).unverifiedNumbers.length, 1, run);
  }
  const grounded = groundsIndex('Open 9.00 to 17.30; renovated 2019 and 2023; 9:00 and 17:30.');
  for (const run of ['9.00-17.30', '2019-2023', `2019 ${String.fromCharCode(0x2013)} 2023`, '9:00-17:30']) {
    assert.deepEqual(checkContacts(`We were ${run}.`, grounded).unverifiedNumbers, [], run);
  }
});

test('a two-group number whose groups stand apart in the grounds is a telephone number unless it reads as a rising range', () => {
  const idx = groundsIndex('Loaves from 555 shekels; founded 1234; area 03; area 020; 7946 and 0456; 2019 and 2023; 1000 and 0999.');
  for (const run of ['555-1234', '020-79460456', '1234-0555', '2023-2019']) assert.equal(checkContacts(`Call ${run} now.`, idx).unverifiedNumbers.length, 1, run);
  assert.deepEqual(checkContacts('Renovated 2019-2023.', idx).unverifiedNumbers, []);
});

test('property: an answer cut to the limit links only allowed addresses and carries no unchecked number', () => {
  const url = 'https://www.bakery.example/menu/seasonal-breads';
  const phone = '020-7946-0123';
  const tail = fc.constantFrom(` See ${url} today.`, ` See [the seasonal menu](${url}) today.`, ` Call ${phone} today.`, `\nCall us on ${phone}.`);
  fc.assert(fc.property(fc.integer({ min: 0, max: 120 }), tail, fc.boolean(), fc.constantFrom('x', 'word. ', 'a b '), (k, end, note, filler) => {
    const body = filler.repeat(Math.ceil((ANSWER_TEXT_MAX - 100 + k) / filler.length)).slice(0, ANSWER_TEXT_MAX - 100 + k);
    const d = deliverAnswer(body + end, { allowed: [url], offered: [], grounds: `Call ${phone}.`, cutOff: note ? 'Ask me to continue.' : null, truncated: note });
    assert.ok(d.answer.length <= ANSWER_TEXT_MAX);
    for (const m of renderAnswerHtml(d.answer).matchAll(/href="([^"]+)"/g)) assert.equal(m[1].replace(/&amp;/g, '&'), url);
    const runs = phoneRuns(d.answer).map((r) => r.run.replace(/\D/g, ''));
    for (const r of runs) assert.equal(r, phone.replace(/\D/g, ''), `an unchecked number ${r}`);
  }), { numRuns: 60 });
});

test('property: an allowed address written raw, whatever characters it holds, is kept whole with nothing left behind', async () => {
  const { encodeAddress } = await import('../src/answer-tokens.js');
  const path = fc.array(fc.constantFrom('a', 'b', '1', '_', '-', '(', ')', "'", '[', ']', '%20', 'é', '!', '*'), { minLength: 1, maxLength: 12 }).map((a) => a.join(''));
  fc.assert(fc.property(path, fc.boolean(), (p, linked) => {
    const u = new URL(`https://book.example.com/${p}`).href;
    const text = linked ? `[Book](${u}) today.` : `Book at ${u} today.`;
    const out = checkLinks(text, [u]).text;
    assert.equal(out, linked ? `[Book](${encodeAddress(u)}) today.` : `Book at ${encodeAddress(u)} today.`);
  }));
});

test('property: digits and addresses seen only inside a web address written without its scheme ground nothing', () => {
  const path = fc.constantFrom('02079460123', '020-7946-0123', 'contact/hello@bakery.example', 'a/02079460123/b');
  fc.assert(fc.property(path, fc.constantFrom('', 'See ', '('), (p, before) => {
    const idx = groundsIndex(`${before}www.bakery.example/${p} today`);
    const c = checkContacts('Call 020-7946-0123 or write to hello@bakery.example', idx);
    assert.ok(c.unverifiedNumbers.length > 0, p);
    assert.deepEqual(c.unverifiedEmails, ['hello@bakery.example']);
  }));
  assert.deepEqual(checkContacts('Call 020-7946-0123', groundsIndex('Phone: 020-7946-0123, site www.bakery.example')).unverifiedNumbers, []);
});

test('property: digits inside a web address written without its scheme in the answer are part of the address, never a number to check', () => {
  const path = fc.constantFrom('02079460123', 'a/02079460123/b', 'menu-2024', 'p?id=9460123');
  fc.assert(fc.property(path, (p) => {
    const c = checkContacts(`See www.bakery.example/${p} today.`, groundsIndex('Open daily.'));
    assert.deepEqual(c.unverifiedNumbers, [], p);
  }));
});

test('property: a grounded range is kept as written even when its digits also spell a grounded phone', () => {
  const pair = fc.tuple(fc.integer({ min: 6, max: 11 }), fc.integer({ min: 12, max: 23 }), fc.constantFrom('00', '30'), fc.constantFrom('00', '30'));
  fc.assert(fc.property(pair, ([a, b, m1, m2]) => {
    const range = `${a}.${m1}-${b}.${m2}`;
    const digits = `${a}${m1}${b}${m2}`;
    const phone = `${digits.slice(0, 3)}-${digits.slice(3)}`;
    const idx = groundsIndex(`Call ${phone}. Open ${range} daily.`);
    const c = checkContacts(`We are open ${range} daily.`, idx);
    assert.equal(c.text, `We are open ${range} daily.`);
    assert.deepEqual(c.unverifiedNumbers, []);
  }));
});

test('property: an address with an internationalised top-level label is read whole and grounds only itself', () => {
  const label = fc.stringMatching(/^[a-z0-9]{2,8}$/).map((s) => `xn--${s}`);
  fc.assert(fc.property(label, label, (a, b) => {
    fc.pre(a !== b);
    const idx = groundsIndex(`Write to hello@bakery.${a} today.`);
    assert.deepEqual(checkContacts(`Write to hello@bakery.${a} today.`, idx).unverifiedEmails, []);
    assert.deepEqual(checkContacts(`Write to hello@bakery.${b} today.`, idx).unverifiedEmails, [`hello@bakery.${b}`]);
  }));
});

test('near misses against a large catalogue of long addresses are searched within a bounded time, and a near miss is still repaired', async () => {
  const { checkLinks: check } = await import('../src/answer-linkcheck.js');
  const base = 'https://www.bakery.example/' + 'a'.repeat(1900);
  const allowed = Array.from({ length: 5000 }, (_, i) => base + String(i).padStart(5, '0'));
  const far = (i) => 'https://www.bakery.example/' + 'a'.repeat(950) + 'Q' + 'a'.repeat(949) + String(i).padStart(5, '0');
  const text = Array.from({ length: 70 }, (_, i) => `See [x](${far(i)}).`).join(' ');
  assert.equal(meetsBound(() => { const ms = timed(() => check(text, allowed)); return ms < 3000 ? '' : `${Math.round(ms)} ms`; }), '');
  const near = check(`See [menu](${allowed[7].slice(0, 500)}Q${allowed[7].slice(501)}).`, allowed);
  assert.deepEqual(near.rewritten.map((r) => r.to), [allowed[7]]);
});

test('property: an entry of the allowed or citable lists that is not a string is left out, never thrown on', () => {
  const junk = fc.oneof(fc.constant(null), fc.constant(undefined), fc.integer(), fc.object(), fc.array(fc.string(), { maxLength: 2 }));
  fc.assert(fc.property(fc.array(junk, { maxLength: 4 }), fc.array(junk, { maxLength: 4 }), (a, c) => {
    const r = deliverAnswer('See https://www.bakery.example/menu today.', {
      allowed: [...a, 'https://www.bakery.example/menu'], citable: [...c, 'https://www.bakery.example/menu'],
      source: 'https://www.bakery.example/menu', grounds: '', found: true,
    });
    assert.equal(r.answer, 'See https://www.bakery.example/menu today.');
    assert.deepEqual(r.sources, ['https://www.bakery.example/menu']);
  }));
});

test('property: a cut-off note of any length never takes the place of the answer it closes', async () => {
  const { ANSWER_TEXT_MAX } = await import('../src/answer.js');
  fc.assert(fc.property(fc.integer({ min: 1, max: ANSWER_TEXT_MAX * 2 }), (noteLen) => {
    const note = 'n'.repeat(noteLen);
    const d = deliverAnswer('Our loaves are fresh. '.repeat(ANSWER_TEXT_MAX / 10), { ...base(), cutOff: note });
    assert.equal(d.ok, true, `note of ${noteLen}`);
    assert.ok(d.answer.startsWith('Our loaves are fresh.'), `note of ${noteLen}`);
    assert.ok(d.answer.length <= ANSWER_TEXT_MAX);
  }), { numRuns: 200 });
});

test('property: a page that failed to read this turn is never the answer\'s source', async () => {
  const fc = (await import('fast-check')).default;
  const { deliverAnswer: deliver } = await import('../src/answer.js');
  const page = fc.constantFrom('https://www.bakery.example/menu', 'https://www.bakery.example/hours', 'https://www.bakery.example/');
  fc.assert(fc.property(page, fc.array(page), fc.array(page), (source, citable, failed) => {
    const r = deliver('We open at nine.', { allowed: [], failed, grounds: '', citable, source, found: true, notFound: 'not found', cutOff: '' });
    if (failed.includes(source)) assert.deepEqual(r.sources, [], `${source} failed and was cited`);
    else assert.deepEqual(r.sources, citable.includes(source) ? [source] : []);
  }), { numRuns: 500 });
});
