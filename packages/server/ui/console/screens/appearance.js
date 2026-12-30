// Appearance: chat title and greeting (saved on blur), accent,
// bubble icon and position (saved at once, one request at a time), and the
// live preview. Every control waits until the site's state has been read.
import { html } from '../lib/lit.js';
import { colourPicker } from '../lib/colour-picker.js';
import { t } from '../lib/t.js';
import { icon } from '../lib/icons.js';
import { currentSite, update, state } from '../lib/store.js';
import { loadScreen, slot, noteView } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { autosave, seed, isSeeded, savedClass } from '../lib/autosave.js';
import { patchSite } from '../lib/sites.js';
import { preview } from './appearance-preview.js';
import { toSquarePng } from './appearance-upload.js';

const SCREEN = 'appearance';
const ICONS = ['chat', 'help', 'support', 'mail', 'cart', 'calendar', 'phone', 'sparkle'];
let queue = Promise.resolve();

async function read(scope) {
  const [tenants, ov] = await Promise.all([scope.call('/api/tenants'), scope.api('/overrides')]);
  const site = (tenants?.tenants || []).find((x) => x.id === scope.site) || null;
  if (site) scope.paint((s) => { seed(s, SCREEN, 'title', site.bot_title || ''); seed(s, SCREEN, 'greeting', site.greeting || ''); patchSite(scope, site); });
  return { site, overrides: ov?.overrides || [] };
}

const saveTitle = autosave(SCREEN, 'title', async (scope, value) => {
  const r = await scope.api('/title', { method: 'POST', body: { bot_title: value } });
  patchSite(scope, { bot_title: r.bot_title });
  return r.bot_title;
});
const saveGreeting = autosave(SCREEN, 'greeting', async (scope, value) => {
  const r = await scope.api('/greeting', { method: 'POST', body: { greeting: value } });
  patchSite(scope, { greeting: r.greeting });
  return r.greeting;
});

function looks(s, site) {
  const o = s.options || {};
  return { accent: (site.accent_color || o.default_accent || '#5e7a00').toLowerCase(), position: site.widget_position || o.default_position || 'right',
    icon: ICONS.includes(site.bubble_icon) ? site.bubble_icon : 'chat' };
}

/** One save at a time; a save that throws never stops the ones queued behind it. */
const queued = (job) => { const run = queue.then(job, job); queue = run.catch(() => undefined); return run; };

/**
 * Saves accent, position and icon together; refusals go to the screen's note. The change is
 * the clicked site's, read from that site's own record when its turn comes: a switch to
 * another site meanwhile never loses it.
 */
function saveLooks(change) {
  const scope = forSite().lasting();
  return queued(async () => {
    const record = (state.sites || []).find((x) => x.id === scope.site);
    if (!record) return;
    const next = { ...looks(state, record), ...change };
    try {
      const r = await scope.api('/appearance', { method: 'POST', body: next });
      patchSite(scope, { accent_color: r.accent, widget_position: r.position, bubble_icon: r.icon });
      scope.paint((s) => { slot(s, SCREEN).notes.looks = null; });
    } catch (err) { scope.paint((s) => { slot(s, SCREEN).notes.looks = { text: err.message, tone: 'bad' }; }); }
  });
}

function customColour(e) {
  const v = String(e.target.value).trim();
  const hex = (v.startsWith('#') ? v : '#' + v).toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(hex)) saveLooks({ accent: hex });
}

async function upload(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  const scope = forSite();
  const say = (text, tone = '') => scope.paint((s) => { slot(s, SCREEN).notes.bubble = { text, tone }; });
  say(t('console.appearance.bubble.reading'));
  try {
    const image = await toSquarePng(file);
    await scope.api('/bubble-image', { method: 'POST', body: { image } });
    patchSite(scope, { bubble_image: true });
    say(t('console.appearance.bubble.saved'), 'ok');
  } catch (err) { say(err.message, 'bad'); }
}

async function clearImage() {
  const scope = forSite();
  try {
    await scope.api('/bubble-image', { method: 'POST', body: { image: null } });
    patchSite(scope, { bubble_image: false });
    scope.paint((s) => { slot(s, SCREEN).notes.bubble = { text: t('console.appearance.bubble.removed'), tone: '' }; });
  } catch (err) { scope.paint((s) => { slot(s, SCREEN).notes.bubble = { text: err.message, tone: 'bad' }; }); }
}

function view(s) {
  const site = currentSite(s);
  const st = slot(s, SCREEN);
  const ready = isSeeded(st, 'title') && !!s.options;
  const L = looks(s, site);
  const accents = [...(s.options?.accents || [])];
  if (s.options && !accents.includes(L.accent) && !accents.includes(s.options.default_accent)) accents.unshift(s.options.default_accent);
  const title = st.draft.title ?? st.saved?.title ?? '';
  const greeting = st.draft.greeting ?? st.saved?.greeting ?? '';
  const typed = (field, handler) => (e) => { handler.input(e); update((x) => { slot(x, SCREEN).draft[field] = e.target.value; }); };
  const chips = (st.data?.overrides || []).filter((o) => o.in_menu).slice(0, s.menuSize || 4).map((o) => o.question);
  return html`<div class="apgrid"><div class="apform" ?inert=${!ready}>
    <div class="apfield"><h2>${t('console.appearance.chat-title.heading')}</h2><p class="hint">${t('console.appearance.chat-title.hint')}</p>
      <input id="bottitle" maxlength="60" class=${savedClass(st, 'title')} placeholder=${t('console.appearance.chat-title.placeholder')}
        .value=${title} ?disabled=${!ready} @input=${typed('title', saveTitle)} @blur=${saveTitle.blur}>
      <div class="apmeta"><span class="hint" id="titlemsg">${noteView(st.notes.title)}</span><span class="apcount">${t('console.appearance.chat-title.counter', { count: title.length })}</span></div></div>
    <div class="apfield"><h2>${t('console.appearance.greeting.heading')}</h2><p class="hint">${t('console.appearance.greeting.hint')}</p>
      <textarea id="greeting" maxlength="200" class=${savedClass(st, 'greeting')} placeholder=${t('console.appearance.greeting.placeholder')}
        .value=${greeting} ?disabled=${!ready} @input=${typed('greeting', saveGreeting)} @blur=${saveGreeting.blur}></textarea>
      <div class="apmeta"><span class="hint">${noteView(st.notes.greeting)}</span><span class="apcount">${t('console.appearance.greeting.counter', { count: greeting.length })}</span></div></div>
    <div class="aprule"></div><h2>${t('console.appearance.colour.heading')}</h2><p class="hint">${t('console.appearance.colour.hint')}</p>
    <div class="apfield tight"><span class="aplabel">${t('console.appearance.accent.label')}</span>
      <div class="swatches" id="swatches">${accents.map((hex) => html`<button type="button" data-accent=${hex} aria-label=${t('console.appearance.swatch.button.label', { hex })}
        title=${hex} aria-pressed=${hex === (site.accent_color || '').toLowerCase() ? 'true' : 'false'} style="background:${hex};color:${hex}" ?disabled=${!ready} @click=${() => saveLooks({ accent: hex })}></button>`)}</div></div>
    ${(colourPicker(accents), '')}    <div class="apfield tight"><span class="aplabel">${t('console.appearance.custom-colour.label')}</span>
      <div class="clr-field" style="color:${L.accent}"><button type="button" aria-labelledby="clr-open-label" ?disabled=${!ready}
        @click=${(e) => e.currentTarget.nextElementSibling.dispatchEvent(new MouseEvent('click', { bubbles: true }))}></button>
        <input id="accenthex" class="coloris" maxlength="7" placeholder=${t('console.appearance.custom-colour.placeholder')} aria-label=${t('console.appearance.custom-colour.aria-label')}
          .value=${L.accent.toUpperCase()} ?disabled=${!ready} @change=${customColour}></div>
      <span class="hint apnote">${t('console.appearance.custom-colour.note')}</span></div>
    <div class="apfield tight"><span class="aplabel">${t('console.appearance.bubble-icon.label')}</span>
      <div class="swatches" id="icons" style=${site.bubble_image ? 'opacity:.45' : ''}>${ICONS.map((n) => html`<button type="button" data-icon=${n}
        aria-label=${t('console.appearance.icon.button.label', { icon: n })} aria-pressed=${n === L.icon ? 'true' : 'false'} ?disabled=${!ready}
        @click=${() => saveLooks({ icon: n })}>${icon('bubble-' + n, { size: 18 })}</button>`)}</div>
      <div class="apupload"><input type="file" id="bubblefile" accept="image/png,image/jpeg" hidden @change=${upload}>
        <button type="button" class="ghost" id="bubblepick" ?disabled=${!ready} @click=${() => document.getElementById('bubblefile').click()}>${
          t(site.bubble_image ? 'console.appearance.bubble.pick.replace' : 'console.appearance.bubble.pick.upload')}</button>
        <button type="button" class="ghost danger" id="bubbleclear" ?hidden=${!site.bubble_image} @click=${clearImage}>${t('console.appearance.bubble-icon.remove-button')}</button>
        <span class="hint">${t('console.appearance.bubble-icon.hint')}</span></div>
      <span class="hint apnote" id="bubblemsg">${noteView(st.notes.bubble)}</span></div>
    <div class="apfield last"><span class="aplabel">${t('console.appearance.position.label')}</span>
      <div class="seg" id="poschoice">${['left', 'right'].map((p) => html`<button type="button" data-pos=${p} aria-pressed=${p === L.position ? 'true' : 'false'}
        ?disabled=${!ready} @click=${() => saveLooks({ position: p })}>${t('console.appearance.position.' + p)}</button>`)}</div>
      <span class="hint apnote" id="appearmsg">${noteView(st.notes.looks)}</span></div>
  </div>${preview({ title: title.trim() || site.name, greeting: greeting.trim(), accent: L.accent, position: L.position, icon: L.icon,
    image: !!site.bubble_image, chips, siteId: site.id })}</div>`;
}

export default {
  detail: true,
  plain: false,
  load(s) { if (currentSite(s)) loadScreen(SCREEN, read); },
  view,
};
