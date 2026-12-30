// The launcher on the host page: one fixed wrapper with an open shadow root holding
// the bubble and, once opened, the chat frame. The browser owns geometry: the
// only script-set positions are the side, the foot offset and the svh anchor.
import { el, adoptCss, whenBody } from './dom.js';
import { launcherCss } from './styles.js';
import { buildGlyph } from './glyph.js';
import { t } from './text.js';

/** Reads 100dvh minus 100svh from two hidden probes; 1..399 is the strip, else 0. */
function measureStrip(root) {
  const d = el('div', 'probe d');
  const s = el('div', 'probe s');
  root.append(d, s);
  const px = d.offsetHeight - s.offsetHeight;
  d.remove(); s.remove();
  return px >= 1 && px <= 399 ? px : 0;
}

/**
 * @param {ReturnType<import('./settings.js').readSettings>} st
 * @param {{bottom:number, preview:boolean}} embed
 */
export function mountLauncher(st, embed) {
  whenBody(() => {
    const host = el('div');
    const set = (k, v) => host.style.setProperty(k, v, 'important');
    set('display', 'block');
    set('position', 'fixed');
    set('z-index', '2147483647');
    set(st.side, '20px');
    set('bottom', embed.bottom + 'px');
    if (!embed.preview) {
      // One owner of the resting position: the svh anchor when the engine takes it.
      set('top', `calc(100svh - ${56 + embed.bottom}px)`);
      if (host.style.getPropertyValue('top')) {
        set('bottom', 'auto');
        set('--er-h', '100dvh');
      }
    }
    const root = host.attachShadow({ mode: 'open' });
    adoptCss(root, launcherCss({ bottom: embed.bottom, side: st.side, accent: st.accent, onaccent: st.onaccent }));

    const bubble = /** @type {HTMLButtonElement} */ (el('button', 'bubble', { type: 'button', 'aria-label': st.title }));
    const showGlyph = () => {
      bubble.replaceChildren();
      const g = buildGlyph(st.icon);
      if (g) bubble.appendChild(g);
      else bubble.textContent = t('widget.launcher.glyph-fallback');
    };
    if (st.bubbleImage) {
      const img = el('img', '', { src: st.bubbleImage, alt: '' });
      img.addEventListener('error', showGlyph, { once: true });
      bubble.appendChild(img);
    } else {
      showGlyph();
    }
    root.appendChild(bubble);
    document.body.appendChild(host);

    /** @type {HTMLIFrameElement|null} */
    let frame = null;
    const phone = () => window.matchMedia('(max-width:480px)').matches;
    const strip = () => (embed.preview ? 0 : measureStrip(root));
    const send = (focus) => {
      if (!frame || !frame.contentWindow) return;
      frame.contentWindow.postMessage({ er: 'strip', px: strip(), desk: !phone(), focus }, '*');
    };

    const open = () => {
      if (!frame) {
        const q = new URLSearchParams({ tenant: st.tenant });
        if (st.tryKey) q.set('key', st.tryKey);
        if (embed.preview) q.set('preview', '1');
        if (embed.preview && st.pa) q.set('pa', st.pa);
        frame = /** @type {HTMLIFrameElement} */ (el('iframe', '', {
          title: st.title, allow: 'clipboard-write', src: `${st.api}/widget/frame?${q}`,
        }));
        frame.addEventListener('load', () => {
          const shown = !!frame && frame.classList.contains('open');
          send(shown && !phone());
        });
        root.appendChild(frame);
      }
      frame.classList.add('open');
      bubble.hidden = true;
      // Focus moves into the chat on a desktop only: on a phone it raises the keyboard.
      if (!phone()) frame.focus();
      send(!phone());
    };
    const close = () => {
      if (!frame) return;
      frame.classList.remove('open');
      bubble.hidden = false;
      bubble.focus();
    };

    bubble.addEventListener('click', open);
    window.addEventListener('resize', () => send(false));
    window.addEventListener('message', (e) => {
      // Window identity, never origin: a sandboxed frame's origin is "null".
      if (!frame || e.source !== frame.contentWindow) return;
      const d = e.data;
      if (d && typeof d === 'object' && d.er === 'close') close();
    });
    if (st.tryKey) open();
  });
}
