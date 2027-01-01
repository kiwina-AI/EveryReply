// Opening hours. The schedule is a draft in screen state; any
// change saves the whole schedule 600 ms later, the closed message on blur.
import { html, nothing } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { currentSite, update, state } from '../lib/store.js';
import { loadScreen, slot, noteView } from '../lib/screen.js';
import { forSite } from '../lib/site.js';
import { autosave, seed, isSeeded, savedClass } from '../lib/autosave.js';
import { patchSite } from '../lib/sites.js';
import { DAYS, TIMES, dayOrder, weekInfo, zones, nowIn } from './hours-time.js';
import { draftFrom, draftWindows, invalid, keptOvernight, overnightNotice, scheduleForMessage, withTime } from './hours-rules.js';
// A day can start at any half hour that leaves a later one to end at.
const STARTS = TIMES.slice(0, -1);

const SCREEN = 'hours';
/** The pending save of each site's schedule. */
const timers = new Map();
/** The queue of hours saves: a schedule save and a message save never cross. */
let queue = Promise.resolve();
/** Each site's message as last stored by this page, ahead of the field's own record: a save that runs after another site is opened reads its own site's. */
const storedMessages = new Map();
/** Each site's schedule draft as last seen on this page, kept for a save that runs after another site is opened. */
const drafts = new Map();
const queued = (job) => { const run = queue.then(job, job); queue = run.catch(() => undefined); return run; };

async function read(scope) {
  const r = await scope.call('/api/tenants');
  const site = (r?.tenants || []).find((x) => x.id === scope.site) || null;
  if (site) scope.paint((s) => { const st = slot(s, SCREEN); st.hours = draftFrom(site); drafts.set(scope.site, structuredClone(st.hours)); seed(s, SCREEN, 'message', site.hours?.message || ''); storedMessages.delete(scope.site); });
  return site;
}

function body(h, message) {
  return { hours: { mode: h.mode, tz: h.tz, capture: h.capture, message,
    windows: draftWindows(h) } };
}


/** Applies a change to the draft and saves the whole schedule 600 ms later. */
function change(fn) {
  const scope = forSite();
  /** The draft as changed, kept for the save: a switch to another site never loses it. */
  let draft = null, draftMessage = '';
  update((s) => {
    const st = slot(s, SCREEN);
    fn(st.hours);
    draft = st.hours ? structuredClone(st.hours) : null;
    if (draft) drafts.set(scope.site, structuredClone(draft));
    draftMessage = storedMessages.has(scope.site) ? storedMessages.get(scope.site) : st.saved?.message ?? '';
  });
  // One pending save per site: a change on another site never cancels it.
  clearTimeout(timers.get(scope.site));
  // The handle is forgotten when its own timer fires, never later in the queue, where it may be a newer one.
  timers.set(scope.site, setTimeout(() => (timers.delete(scope.site), queued(async () => {
    let h = draft, message = storedMessages.has(scope.site) ? storedMessages.get(scope.site) : draftMessage;
    scope.paint((s) => { const st = slot(s, SCREEN); h = st.hours; message = storedMessages.has(scope.site) ? storedMessages.get(scope.site) : st.saved?.message ?? ''; });
    if (!h) return;
    const bad = invalid(h, t);
    if (bad) { scope.paint((s) => { slot(s, SCREEN).notes.hours = { text: bad, tone: 'bad' }; }); return; }
    try {
      const r = await scope.api('/hours', { method: 'POST', body: body(h, message) });
      patchSite(scope, { hours: r.hours });
      const empty = h.mode === 'schedule' && !h.days.some((d) => d.on);
      scope.paint((s) => { slot(s, SCREEN).notes.hours = null; });
      if (empty) setTimeout(() => scope.paint((s) => { slot(s, SCREEN).notes.hours = { text: t('console.hours.notice.no-days'), tone: 'warn' }; }), 500);
    } catch (err) { scope.paint((s) => { slot(s, SCREEN).notes.hours = { text: err.message, tone: 'bad' }; }); }
  })), 600));
}

const saveMessage = autosave(SCREEN, 'message', (scope, value) => queued(async () => {
  // The schedule sent with the message is the saved site's own: its draft on screen,
  // else its draft as last seen here, else its stored record.
  const record = (state.sites || []).find((x) => x.id === scope.site);
  let h = drafts.get(scope.site) ?? (record ? draftFrom(record) : null);
  scope.paint((s) => { h = slot(s, SCREEN).hours ?? h; });
  h = scheduleForMessage(h, record, t);
  if (!h) return value;
  const r = await scope.api('/hours', { method: 'POST', body: body(h, value) });
  patchSite(scope, { hours: r.hours });
  const text = r.hours?.message ?? value;
  storedMessages.set(scope.site, text);
  return text;
}));

function setMode(mode, siteUrl) {
  change((h) => {
    h.mode = mode;
    if (mode === 'schedule' && !h.days.some((d) => d.on)) {
      const off = weekInfo(siteUrl).weekend;
      h.days.forEach((d, i) => { d.on = !off.includes(i); });
    }
  });
}

function times(list, value, disabled, onChange) {
  return html`<select ?disabled=${disabled} @change=${(e) => onChange(e.target.value)}>${list.map((x) => html`<option value=${x} ?selected=${x === value}>${t('console.hours.time.option', { time: x })}</option>`)}</select>`;
}

function intro() {
  const text = t('console.opening-hours.intro');
  const m = / no /.exec(text);
  return m ? html`${text.slice(0, m.index + 1)}<b>no</b>${text.slice(m.index + 3)}` : text;
}

function view(s) {
  const site = currentSite(s);
  const st = slot(s, SCREEN);
  const h = st.hours;
  const ready = !!h && isSeeded(st, 'message');
  const sched = ready && h.mode === 'schedule';
  const capture = !!h?.capture;
  return html`<p class="hint hoursintro">${intro()}</p>
    <div class="row hoursmode"><label class="pick"><input type="radio" name="hmode" id="hmode-always" ?disabled=${!ready} .checked=${!sched}
      @change=${() => setMode('always', site.site_url)}>${t('console.opening-hours.mode.always')}</label>
      <label class="pick"><input type="radio" name="hmode" id="hmode-sched" ?disabled=${!ready} .checked=${sched}
      @change=${() => setMode('schedule', site.site_url)}>${t('console.opening-hours.mode.schedule')}</label></div>
    <table id="hourstable"><tbody>${dayOrder(site.site_url).map((d) => {
      const day = h?.days[d] || { on: false, start: '09:00', end: '17:00' };
      const off = !sched || !day.on;
      return html`<tr class=${sched && day.on ? '' : 'off'}><td class="dcell"><label class="pick"><input type="checkbox" ?disabled=${!sched} .checked=${day.on}
          @change=${(e) => change((x) => { x.days[d].on = e.target.checked; })}>${t('console.hours.day.' + DAYS[d])}</label></td>
        <td class="hint"><span class="lng">${t('console.hours.row.from')}</span></td>
        <td>${times(withTime(STARTS, day.start), day.start, off, (v) => change((x) => { x.days[d].start = v; if (x.days[d].end <= v) x.days[d].end = TIMES.find((y) => y > v) || '23:30'; }))}</td>
        <td class="hint"><span class="lng">${t('console.hours.row.to')}</span><span class="shrt">${t('console.hours.row.to.short')}</span></td>
        <td>${times(withTime([...(keptOvernight(day) ? [day.end] : []), ...TIMES.filter((x) => x > day.start)], day.end > day.start || keptOvernight(day) ? day.end : ''), day.end, off, (v) => change((x) => { x.days[d].end = v; }))}</td></tr>`;
    })}</tbody></table>
    <p class="hint" id="hoursmsg">${st.notes.hours || !h || !overnightNotice(h, t) ? noteView(st.notes.hours) : noteView({ text: overnightNotice(h, t), tone: 'warn' })}</p>
    <div class="row tzrow"><label class="hint" for="tz">${t('console.opening-hours.time-zone.label')}</label>
      <select id="tz" ?disabled=${!sched} @change=${(e) => change((x) => { x.tz = e.target.value; })}>${h ? zones(h.tz).map((z) => html`<option ?selected=${z === h.tz}>${z}</option>`) : nothing}</select>
      <span class="hint" id="tznow">${h ? t('console.hours.zone.now', { time: nowIn(h.tz) }) : nothing}</span></div>
    <h3>${t('console.opening-hours.capture.heading')}</h3>
    <div class="row"><label class="pick"><input type="checkbox" id="hcapture" ?disabled=${!sched} .checked=${capture}
      @change=${(e) => change((x) => { x.capture = e.target.checked; })}>${t('console.opening-hours.capture.checkbox')}</label></div>
    <p class="hint" id="capturehint">${t(capture ? 'console.hours.capture.hint.on' : 'console.hours.capture.hint.off')}</p>
    <h3 class="closedhead">${t('console.opening-hours.closed-message.heading')}</h3><p class="hint">${t('console.opening-hours.closed-message.hint')}</p>
    <textarea id="closedmsg" maxlength="300" class=${savedClass(st, 'message')} ?disabled=${!sched} .value=${st.saved?.message ?? ''}
      placeholder=${t(capture ? 'console.hours.closed-message.placeholder.capture' : 'console.opening-hours.closed-message.placeholder')}
      @input=${saveMessage.input} @blur=${saveMessage.blur}></textarea>
    <p class="hint" id="closedsaved">${noteView(st.notes.message)}</p>`;
}

export default {
  detail: true,
  plain: false,
  load(s) { if (currentSite(s)) loadScreen(SCREEN, read); },
  view,
};
