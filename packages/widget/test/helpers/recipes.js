// How each widget reference state is reached. The data
// is the capture bed's: "Example Shop", its three menu questions and its answers.
import { t } from '../../../core/src/strings.js';
import { API, siteConfig, openChat, askTyped, chat } from './harness.js';

const FORMATTED = 'Delivery prices:\n\n- **Standard:** 6 dollars, three to five working days\n- **Express:** 15 dollars, next working day\n\nSee [Delivery](https://shop.example.com/delivery) for details.';
const HOURS = 'The studio answers messages Monday to Friday, 9:00 to 17:00.';
const MODEL = 'Standard delivery takes three to five working days and costs 6 dollars. Orders over 80 dollars are delivered free of charge.';
const CUSTOM = 'Yes. Write to the studio with the pieces and colours you would like.';
const ok = (answer, extra = {}) => ({ answer, sources: [], sig: 'sig-example', suggestions: [], elapsed_ms: 5, ...extra });

/** Bed answers keyed by question; "gift wrapping" never answers, "engraving" fails. */
async function bedAnswer(body, route) {
  const q = String(body.question || '');
  if (/gift wrapping/i.test(q)) return undefined;
  if (/gift cards/i.test(q)) { await route.abort('failed'); return undefined; }
  if (/engraving/i.test(q)) return ok('', { error: t('api.error.ask.unavailable'), code: 'llm_unavailable' });
  if (/delivery cost/i.test(q)) return ok(FORMATTED);
  if (/opening hours/i.test(q)) return ok(HOURS);
  if (/standard delivery take/i.test(q)) return ok(MODEL);
  if (/custom set/i.test(q)) {
    return ok(CUSTOM, { attachment: { url: `${API}/files/ring.png`, name: 'custom-set.png', mime: 'image/png', size: 48213, inline: true } });
  }
  if (/visit the studio/i.test(q)) return ok(t('answer.he.unreadable'));
  return ok(HOURS);
}

const LEFT = { accent: '#0066d6', onaccent: '#ffffff', accenttext: '#0066d6', position: 'left' };
const CLOSED = { closed: true, closed_message: t('answer.en.closed.default') };
const RTL = {
  greeting: t('answer.he.not-found'),
  menu: ['What are your opening hours?', 'Do you ship internationally?', 'Can I order a custom set?', 'Can I visit the studio?'],
};
const uploadFile = (name) => async (page) => {
  await openChat(page);
  await chat(page).locator('input[type=file]').setInputFiles({ name, mimeType: 'image/png', buffer: Buffer.from('png') });
  await chat(page).locator('.clip:not(.busy)').waitFor();
};
const hover = async (page) => { await page.locator('button.bubble').hover(); };

/** @type {Record<string, {config?: object, upload?: (b:string)=>any, run: (page: any) => Promise<void>}>} */
export const RECIPES = {
  'closed': { run: async () => {} },
  'closed-hover': { run: hover },
  'open': { run: openChat },
  'answer-formatted': { run: async (p) => { await openChat(p); await askTyped(p, 'What does delivery cost?'); } },
  'answer-followups': { run: async (p) => {
    await openChat(p); await askTyped(p, 'What does delivery cost?'); await askTyped(p, 'What are your opening hours?');
  } },
  'answer-model': { run: async (p) => {
    await openChat(p); await askTyped(p, 'What does delivery cost?'); await askTyped(p, 'What are your opening hours?');
    await askTyped(p, 'How long does standard delivery take for a large order?');
  } },
  'typing': { run: async (p) => {
    await openChat(p); await askTyped(p, 'What does delivery cost?'); await askTyped(p, 'What are your opening hours?');
    await askTyped(p, 'How long does standard delivery take for a large order?');
    await askTyped(p, 'Is gift wrapping available?', { settle: false });
    await chat(p).locator('.dots').waitFor();
  } },
  'answer-attachment': { run: async (p) => {
    await openChat(p); await askTyped(p, 'Can I order a custom set?');
    await chat(p).locator('.filecard img').evaluate((img) => img.decode());
  } },
  'error-server': { run: async (p) => { await openChat(p); await askTyped(p, 'Do you offer engraving?'); } },
  'error-network': { run: async (p) => { await openChat(p); await askTyped(p, 'Do you sell gift cards?'); } },
  'upload': { run: uploadFile('order-photo.png') },
  'closed-after-escape': { run: async (p) => {
    await openChat(p); await chat(p).locator('input.q').press('Escape'); await p.locator('button.bubble').waitFor();
  } },
  'closed-left-accent': { config: LEFT, run: async () => {} },
  'closed-hover-left-accent': { config: LEFT, run: hover },
  'open-left-accent': { config: LEFT, run: openChat },
  'closed-closed-hours': { config: CLOSED, run: async () => {} },
  'closed-hover-closed-hours': { config: CLOSED, run: hover },
  'open-closed-hours': { config: CLOSED, run: openChat },
  'rtl-open': { config: RTL, run: openChat },
  'rtl-upload': { config: RTL, upload: () => ({ ok: true, answer: t('answer.he.attachment-received') }), run: uploadFile('mug.png') },
  'rtl-answer': { config: RTL, upload: () => ({ ok: true, answer: t('answer.he.attachment-received') }), run: async (p) => {
    await uploadFile('mug.png')(p);
    await askTyped(p, 'Can I visit the studio?');
  } },
};

export { bedAnswer, siteConfig };
