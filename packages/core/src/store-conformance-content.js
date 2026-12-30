// Conformance cases: curated answers, documents, conversation turns and retention.
import { primary, attachment, START_MS } from './store-conformance-kit.js';
import { newId } from './ids.js';

const iso = (ms) => new Date(ms).toISOString();
const DAY = 86_400_000;

/** @type {import('./store-conformance.js').Case[]} */
export const contentCases = [
  {
    title: 'curated answers round-trip, list in creation order, and join the menu while it has room',
    methods: ['addOverride', 'listOverrides', 'getOverride', 'updateOverride'],
    async run({ s, assert, menuSize }) {
      const t = await primary(s);
      const made = [];
      for (let i = 0; i < menuSize + 2; i++) {
        made.push(await s.addOverride(t.id, { question: `Q${i}`, answer: `A${i}`, url: i ? null : 'https://shop.example.com/a', origin: i === 1 ? 'suggested' : undefined }));
      }
      assert.deepEqual(made[0], { id: made[0].id, question: 'Q0', answer: 'A0', url: 'https://shop.example.com/a',
        origin: 'manual', in_menu: true, attachment: null, hits: 0, created_at: iso(START_MS) });
      assert.equal(made[1].origin, 'suggested');
      assert.deepEqual(made.map((o) => o.in_menu), made.map((_, i) => i < menuSize));
      assert.deepEqual((await s.listOverrides(t.id)).map((o) => o.question), made.map((o) => o.question));
      assert.deepEqual(await s.getOverride(t.id, made[2].id), made[2]);
      const ed = await s.updateOverride(t.id, made[1].id, { answer: 'edited' });
      assert.deepEqual([ed.question, ed.answer, ed.origin], ['Q1', 'edited', 'manual']);
    },
  },
  {
    title: 'drafted answers skip questions already answered and are saved as suggested',
    methods: ['addOverrides'],
    async run({ s, assert, menuSize }) {
      const t = await primary(s);
      await s.addOverride(t.id, { question: 'Do you deliver?', answer: 'Yes.' });
      const added = await s.addOverrides(t.id, [
        { question: '  do you DELIVER? ', answer: 'dup' }, { question: 'Hours?', answer: '9-5', url: 'https://shop.example.com/h' },
        { question: 'hours?', answer: 'dup in batch' }, ...Array.from({ length: menuSize }, (_, i) => ({ question: `X${i}`, answer: 'x' })),
      ]);
      assert.deepEqual(added.map((o) => o.question), ['Hours?', ...Array.from({ length: menuSize }, (_, i) => `X${i}`)]);
      assert.ok(added.every((o) => o.origin === 'suggested'));
      assert.equal(added[0].url, 'https://shop.example.com/h');
      assert.equal((await s.listOverrides(t.id)).filter((o) => o.in_menu).length, menuSize);
      assert.deepEqual(await s.addOverrides(t.id, [{ question: 'hours?', answer: 'again' }]), []);
    },
  },
  {
    title: 'the opening menu never exceeds its cap, also under concurrent ticks',
    methods: ['setOverrideMenu'],
    async run({ s, assert, menuSize }) {
      const t = await primary(s);
      const all = [];
      for (let i = 0; i < menuSize * 2; i++) all.push(await s.addOverride(t.id, { question: `Q${i}`, answer: 'A' }));
      for (const o of all) if (o.in_menu) assert.equal((await s.setOverrideMenu(t.id, o.id, false)).ok, true);
      const ticks = await Promise.all(all.map((o) => s.setOverrideMenu(t.id, o.id, true)));
      assert.equal(ticks.filter((r) => r.ok).length, menuSize);
      assert.ok(ticks.filter((r) => !r.ok).every((r) => r.code === 'menu_full'));
      assert.equal((await s.listOverrides(t.id)).filter((o) => o.in_menu).length, menuSize);
      const inMenu = (await s.listOverrides(t.id)).find((o) => o.in_menu);
      assert.equal((await s.setOverrideMenu(t.id, inMenu.id, true)).ok, true, 'ticking a ticked answer is not a new place');
    },
  },
  {
    title: 'serve counts are incremented atomically and never lost',
    methods: ['incrementOverrideHits'],
    async run({ s, assert }) {
      const t = await primary(s);
      const o = await s.addOverride(t.id, { question: 'Q', answer: 'A' });
      const got = await Promise.all(Array.from({ length: 40 }, () => s.incrementOverrideHits(t.id, o.id)));
      assert.deepEqual([...got].sort((a, b) => a - b), Array.from({ length: 40 }, (_, i) => i + 1));
      assert.equal((await s.getOverride(t.id, o.id)).hits, 40);
    },
  },
  {
    title: 'replacing, removing and deleting a curated attachment return the file to unlink',
    methods: ['setOverrideAttachment', 'deleteOverride'],
    async run({ s, assert }) {
      const t = await primary(s);
      const o = await s.addOverride(t.id, { question: 'Q', answer: 'A' });
      const f1 = newId(), f2 = newId();
      const a = await s.setOverrideAttachment(t.id, o.id, attachment(f1));
      assert.deepEqual(a, { row: { ...o, attachment: attachment(f1) }, files: [] });
      assert.deepEqual((await s.setOverrideAttachment(t.id, o.id, attachment(f2, 'list.pdf'))).files, [f1]);
      assert.deepEqual((await s.setOverrideAttachment(t.id, o.id, null)).files, [f2]);
      assert.equal((await s.getOverride(t.id, o.id)).attachment, null);
      await s.setOverrideAttachment(t.id, o.id, attachment(f1));
      assert.deepEqual(await s.deleteOverride(t.id, o.id), { files: [f1] });
      assert.equal(await s.getOverride(t.id, o.id), null);
      assert.equal(await s.deleteOverride(t.id, o.id), null);
    },
  },
  {
    title: 'documents round-trip with their original bytes and list without chunks or bytes',
    methods: ['addDocument', 'listDocuments', 'listDocumentChunks', 'getDocument', 'deleteDocument'],
    async run({ s, assert }) {
      const t = await primary(s);
      const chunks = [{ text: 'Opening hours are nine to five on weekdays.', header: 'price list | Hours' }];
      const original = 'AAEC/f7/aGVsbG8=';
      const d = await s.addDocument(t.id, { name: 'price-list.pdf', bytes: 11, mimetype: 'application/pdf', original, chunks });
      const old = await s.addDocument(t.id, { name: 'old.txt', bytes: 0, chunks });
      assert.deepEqual(d, { id: d.id, name: 'price-list.pdf', bytes: 11, mimetype: 'application/pdf',
        created_at: iso(START_MS), chunk_count: 1, has_original: true });
      assert.deepEqual([old.mimetype, old.has_original], [null, false]);
      assert.deepEqual(await s.listDocuments(t.id), [d, old]);
      assert.deepEqual(await s.getDocument(t.id, d.id), { ...d, chunks, original });
      assert.equal((await s.getDocument(t.id, old.id)).original, null);
      assert.deepEqual(await s.listDocumentChunks(t.id), [{ id: d.id, name: 'price-list.pdf', chunks }, { id: old.id, name: 'old.txt', chunks }]);
      assert.deepEqual(await s.deleteDocument(t.id, d.id), { files: [] });
      assert.equal(await s.getDocument(t.id, d.id), null);
      assert.equal(await s.deleteDocument(t.id, d.id), null);
    },
  },
  {
    title: 'every field of a turn round-trips, absent fields read as defaults, newest first by time',
    methods: ['addConversation', 'listConversations', 'getConversation', 'countConversations'],
    async run({ s, assert, clock }) {
      const t = await primary(s);
      const f = newId();
      const full = { channel: 'voice', question: 'Q', answer: 'A', sources: ['https://shop.example.com/a'],
        trace: { found: true, tokens: { in: 3, out: 4, calls: 1 } }, override_hit: true, session_id: 's'.repeat(64),
        attachment: attachment(f, 'photo.png'), closed: false };
      const a = await s.addConversation(t.id, full);
      assert.deepEqual(a, { row: { id: a.row.id, ...full, created_at: iso(START_MS) }, purged: 0, files: [] });
      clock.advance(1000);
      const b = await s.addConversation(t.id, { question: 'closed?', answer: '', closed: true });
      assert.deepEqual(b.row, { id: b.row.id, channel: 'widget', question: 'closed?', answer: '', sources: [], trace: {},
        override_hit: false, session_id: null, attachment: null, closed: true, created_at: iso(START_MS + 1000) });
      const c = await s.addConversation(t.id, { question: 'same ms', answer: 'x' });
      const list = await s.listConversations(t.id);
      assert.deepEqual(list.map((r) => r.id), [c.row.id, b.row.id, a.row.id]);
      assert.deepEqual(await s.listConversations(t.id, { limit: 1 }), [c.row]);
      assert.deepEqual((await s.listConversations(t.id, { since: iso(START_MS + 1000) })).map((r) => r.id), [c.row.id, b.row.id]);
      assert.deepEqual(await s.getConversation(t.id, a.row.id), a.row);
      assert.equal(await s.countConversations(t.id), 3);
    },
  },
  {
    title: 'the bytes of a site\'s stored files are the sum of its turns\' and its curated answers\' attachment sizes, and nothing for another site',
    methods: ['uploadBytes'],
    async run({ s, assert }) {
      const t = await primary(s);
      assert.equal(await s.uploadBytes(t.id), 0);
      await s.addConversation(t.id, { question: 'a', answer: 'x', attachment: { ...attachment(newId(), 'a.png'), size: 1000 } });
      await s.addConversation(t.id, { question: 'b', answer: 'x', attachment: { ...attachment(newId(), 'b.png'), size: 2500 } });
      await s.addConversation(t.id, { question: 'c', answer: 'x' });
      assert.equal(await s.uploadBytes(t.id), 3500);
      const o = await s.addOverride(t.id, { question: 'Menu?', answer: 'Attached.' });
      await s.setOverrideAttachment(t.id, o.id, { ...attachment(newId(), 'menu.pdf'), size: 700 });
      assert.equal(await s.uploadBytes(t.id), 4200);
      assert.equal(await s.uploadBytes('not-a-site'), 0);
    },
  },
  {
    title: 'a session id longer than the limit is stored cut to it, and its conversation can be deleted by that id',
    methods: ['addConversation', 'deleteConversation'],
    async run({ s, assert }) {
      const t = await primary(s);
      const long = 's'.repeat(100);
      const a = await s.addConversation(t.id, { question: 'q', answer: 'a', session_id: long });
      assert.equal(a.row.session_id, 's'.repeat(64));
      await s.deleteConversation(t.id, 's'.repeat(64));
      assert.equal(await s.countConversations(t.id), 0);
      const empty = await s.addConversation(t.id, { question: 'q', answer: 'a', session_id: '' });
      assert.equal(empty.row.session_id, null, 'an empty session id is stored as none');
      await s.deleteConversation(t.id, `solo:${empty.row.id}`);
      assert.equal(await s.countConversations(t.id), 0, 'and the turn is deletable by its solo id');
    },
  },
  {
    title: 'a conversation is deleted by session id or solo id with the files its turns carried',
    methods: ['deleteConversation'],
    async run({ s, assert }) {
      const t = await primary(s);
      const f = newId();
      await s.addConversation(t.id, { question: '1', answer: 'a', session_id: 'abc' });
      await s.addConversation(t.id, { question: '2', answer: 'a', session_id: 'abc', attachment: attachment(f) });
      const solo = await s.addConversation(t.id, { question: '3', answer: 'a' });
      const kept = await s.addConversation(t.id, { question: '4', answer: 'a', session_id: 'other' });
      assert.deepEqual(await s.deleteConversation(t.id, 'abc'), { deleted: 2, files: [f] });
      assert.deepEqual(await s.deleteConversation(t.id, 'abc'), { deleted: 0, files: [] });
      assert.deepEqual(await s.deleteConversation(t.id, `solo:${kept.row.id}`), { deleted: 0, files: [] });
      assert.deepEqual(await s.deleteConversation(t.id, `solo:${solo.row.id}`), { deleted: 1, files: [] });
      assert.equal(await s.deleteConversation(t.id, 'x'.repeat(65)), null);
      assert.deepEqual((await s.listConversations(t.id)).map((r) => r.id), [kept.row.id]);
    },
  },
  {
    title: 'the write purge spares the new row and rows with a file; forever keeps everything',
    methods: ['addConversation', 'setRetention'],
    async run({ s, assert, clock }) {
      const t = await primary(s);
      const f = newId();
      await s.addConversation(t.id, { question: 'old', answer: 'a' });
      await s.addConversation(t.id, { question: 'old file', answer: 'a', attachment: attachment(f) });
      clock.advance(31 * DAY);
      const r = await s.addConversation(t.id, { question: 'new', answer: 'a' });
      assert.deepEqual([r.purged, r.files], [1, []]);
      assert.deepEqual((await s.listConversations(t.id)).map((x) => x.question), ['new', 'old file']);
      clock.advance(1);
      assert.deepEqual(await s.setRetention(t.id, 0), { retention_days: 0, purged: 2, files: [f] });
      const kept = await s.addConversation(t.id, { question: 'now', answer: 'a', attachment: attachment(newId()) });
      assert.equal(kept.purged, 0);
      assert.equal(await s.countConversations(t.id), 1, 'under keep-nothing the new row is still written');
      assert.deepEqual(await s.setRetention(t.id, null), { retention_days: null, purged: 0, files: [] });
      clock.advance(5000 * DAY);
      assert.equal((await s.addConversation(t.id, { question: 'later', answer: 'a' })).purged, 0);
      assert.equal((await s.getTenant(t.id)).retention_days, null);
      let refused = 0;
      for (const bad of [-1, 3651, 1.5, '30']) { try { await s.setRetention(t.id, bad); } catch { refused++; } }
      assert.equal(refused, 4);
    },
  },
  {
    title: 'the scheduled sweep purges every site by its own retention with exact days',
    methods: ['purgeConversations'],
    async run({ s, assert, clock }) {
      const t = await primary(s);
      const tmp = (await s.createTenant({ name: 't', site_url: 'https://example.com/', expires_at: START_MS + 1000 * DAY })).row;
      await s.setRetention(t.id, 7);
      await s.setRetention(tmp.id, null);
      const f = newId();
      await s.addConversation(t.id, { question: 'edge', answer: 'a', attachment: attachment(f) });
      await s.addConversation(tmp.id, { question: 'kept', answer: 'a' });
      clock.advance(7 * DAY);
      assert.deepEqual(await s.purgeConversations(), { purged: 0, files: [] }, 'exactly seven days old is kept');
      clock.advance(1);
      assert.deepEqual(await s.purgeConversations(), { purged: 1, files: [f] });
      assert.equal(await s.countConversations(tmp.id), 1);
    },
  },
];
