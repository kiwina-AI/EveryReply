// The widget's two stylesheets. CSS owns every position;
// the phone values are a media query on the frame's own viewport, never a script
// reading its width. Colours interpolated here are validated #rrggbb only.
import { isHex6 } from './dom.js';

const FONT = 'system-ui,-apple-system,Segoe UI,sans-serif';

/**
 * Launcher sheet: bubble and frame, inside the wrapper's shadow root.
 * @param {{bottom:number, side:'left'|'right', accent?:string, onaccent?:string}} o
 */
export function launcherCss(o) {
  const paint = isHex6(o.accent) && isHex6(o.onaccent)
    ? `background:${o.accent};color:${o.onaccent}` : 'background:#14213D;color:#EDF0E4';
  return `:host,*{box-sizing:border-box;font-family:${FONT}}
[hidden]{display:none!important}
.bubble{width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;${paint};font-size:24px;box-shadow:0 6px 24px rgba(0,0,0,.22)}
.bubble img{width:34px;height:34px;border-radius:50%;object-fit:cover}
iframe{position:fixed;border:0;background:transparent;display:none;width:min(380px,calc(100vw - 40px));height:min(520px,calc(var(--er-h,100vh) - 120px));bottom:${o.bottom + 68}px;${o.side}:20px;border-radius:14px;box-shadow:0 12px 48px rgba(0,0,0,.28)}
iframe.open{display:block}
.probe{position:fixed;left:0;top:0;width:1px;visibility:hidden;pointer-events:none}
.probe.d{height:100vh;height:100dvh}
.probe.s{height:100vh;height:100svh}
@media (max-width:480px){iframe{top:0;left:0;right:0;bottom:auto;width:100%;height:var(--er-h,100%);border-radius:0;box-shadow:none}}`;
}

/**
 * Panel sheet inside the chat frame. Accent overrides apply only when accent and
 * on-accent are both valid.
 * @param {{accent?:string, onaccent?:string, accenttext?:string}} c
 */
export function panelCss(c) {
  let over = '';
  if (isHex6(c.accent) && isHex6(c.onaccent)) {
    const text = isHex6(c.accenttext) ? c.accenttext : c.accent;
    over = `:host{--k-head:${c.accent};--k-accent:${c.accent};--k-onhead:${c.onaccent};--k-onaccent:${c.onaccent};--k-accenttext:${text}}\n`;
  }
  return `:host{--k-bg:#FCFCFA;--k-bot:#F3F5EC;--k-ink:#12182B;--k-dim:#5F6675;--k-line:#E3E7D8;--k-soft:#F6F8F0;--k-head:#14213D;--k-accent:#5E7A00;--k-onaccent:#FFFFFF;--k-accenttext:#5E7A00;--k-onhead:#EDF0E4;position:absolute;inset:0}
${over}:host,*{box-sizing:border-box;font-family:${FONT}}
[hidden]{display:none!important}
.panel{display:flex;flex-direction:column;width:100%;height:100%;background:var(--k-bg);overflow:hidden;overscroll-behavior:contain;font-family:${FONT};color:var(--k-ink)}
.hd{background:var(--k-head);color:var(--k-onhead);padding:12px 14px;font-weight:600;font-size:14px;display:flex;align-items:center;gap:8px}
.hd span{flex:1}
.x{background:transparent;border:0;color:inherit;font-size:22px;line-height:1;padding:0 2px;opacity:.85;cursor:pointer}
.x:hover{opacity:1}
.x:focus-visible{outline:2px solid var(--k-onhead);outline-offset:2px}
.ai{background:var(--k-soft);padding:6px 14px;font-size:11.5px;color:var(--k-dim);border-bottom:1px solid var(--k-line)}
.log{flex:1;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:14px;display:flex;flex-direction:column;gap:10px;background:var(--k-bg)}
/* A raised keyboard on a touch screen scrolls the page to the composer, leaving the foot of the transcript in view: the conversation sits on the composer while it is typed in. */
@media (pointer:coarse){.panel:has(.q:focus) .log>:first-child{margin-top:auto}}
.msg{max-width:85%;padding:9px 12px;border-radius:12px;font-size:14px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere;text-align:start}
.me{align-self:flex-end;background:var(--k-accent);color:var(--k-onaccent);border-bottom-right-radius:3px}
.bot{align-self:flex-start;background:var(--k-bot);color:var(--k-ink);border:1px solid var(--k-line);border-bottom-left-radius:3px}
.dots{display:inline-block;animation:b 1.2s infinite}
@keyframes b{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.dots{animation:none}}
.bot a{color:var(--k-accenttext);text-decoration:underline;overflow-wrap:anywhere}
.bot img.inl{display:block;max-width:100%;max-height:200px;width:auto;border-radius:10px;margin-top:6px;border:1px solid var(--k-line)}
.filechip{display:flex;gap:9px;align-items:center;margin-top:8px;padding:8px 9px;border:1px solid var(--k-line);border-radius:10px;background:var(--k-bg);text-decoration:none;max-width:100%}
.filechip:hover{border-color:var(--k-accent)}
.filechip:focus-visible,.filecard:focus-visible{outline:2px solid var(--k-accent);outline-offset:2px}
.glyph{flex:none;width:54px;height:54px;border-radius:7px;background:var(--k-bot);border:1px solid var(--k-line);font-size:11px;font-weight:700;color:var(--k-dim);display:flex;align-items:center;justify-content:center}
.finfo{min-width:0}
.fname{display:block;font-size:13px;color:var(--k-accenttext);overflow-wrap:anywhere}
.fmeta{display:block;font-size:11.5px;color:var(--k-dim);margin-top:2px}
.filecard{display:block;margin-top:8px}
.filecard img{display:block;max-width:100%;max-height:200px;width:auto;border-radius:10px;border:1px solid var(--k-line)}
.filecard:hover img{border-color:var(--k-accent)}
.menu{display:flex;flex-direction:column;align-self:flex-start;max-width:94%;align-items:flex-start;gap:6px}
.menu button{font:inherit;font-size:14px;text-align:start;padding:10px 12px;border:1px solid var(--k-accenttext);background:transparent;color:var(--k-accenttext);border-radius:10px;line-height:1.35;cursor:pointer}
.qr{display:flex;flex-wrap:wrap;gap:6px;align-self:flex-start;max-width:94%}
.qr button{font:inherit;font-size:13px;padding:5px 12px;border-radius:999px;border:1px solid var(--k-accenttext);color:var(--k-accenttext);background:transparent;line-height:1.3;cursor:pointer;text-align:start}
.menu button:hover,.qr button:hover{background:var(--k-accent);color:var(--k-onaccent)}
.menu button:focus-visible,.qr button:focus-visible{outline:2px solid var(--k-accent);outline-offset:2px}
.ask{display:flex;gap:8px;padding:10px;border-top:1px solid var(--k-line);background:var(--k-bg)}
.clip{flex:none;width:36px;height:36px;display:inline-flex;align-items:center;justify-content:center;border-radius:8px;cursor:pointer;color:var(--k-dim);border:1px solid var(--k-line);background:var(--k-bg)}
.clip:hover{color:var(--k-accent);border-color:var(--k-accent)}
.clip.busy{opacity:.5;cursor:default}
.q{flex:1 1 0;min-width:0;padding:9px 11px;border:1px solid var(--k-line);border-radius:8px;font-size:14px;outline:none;background:#fff;color:var(--k-ink)}
.q::placeholder{color:var(--k-dim)}
.q:focus{border-color:var(--k-accent)}
.send{flex:0 0 auto;padding:9px 15px;border:0;border-radius:8px;background:var(--k-accent);color:var(--k-onaccent);font-size:14px;cursor:pointer}
.send:disabled{opacity:.5;cursor:default}
.send:focus-visible{outline:2px solid var(--k-onhead);outline-offset:2px}
@media (max-width:480px){.msg{font-size:15px;max-width:92%}.q{font-size:16px}.menu button{font-size:15px;padding:11px 13px}.qr button{font-size:14px}}`;
}
