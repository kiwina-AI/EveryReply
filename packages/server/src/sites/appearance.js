// Widget appearance: the accent and its readable foreground (WCAG 2.1 contrast,
// 4.5:1), the accent used as text, the offered swatches and
// the eight bubble glyphs, read from the shipped icon files (no icon is drawn
// here;).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ACCENTS = Object.freeze(['#0a0f2c', '#0066d6', '#2f7d1e', '#5e7a00', '#b4461b', '#6d3fc0', '#0f6e68']);
export const DEFAULT_ACCENT = '#5e7a00';
export const POSITIONS = Object.freeze(['right', 'left']);
export const DEFAULT_POSITION = 'right';
export const GLYPHS = Object.freeze(['chat', 'help', 'support', 'mail', 'cart', 'calendar', 'phone', 'sparkle']);
export const DEFAULT_GLYPH = 'chat';
export const WHITE = '#ffffff';
export const INK = '#14181F';
export const WIDGET_SURFACE = '#f3f5ec';
export const MIN_CONTRAST = 4.5;

const ICON_DIR = new URL('../../ui/assets/icons/', import.meta.url);

/** The inner markup of a shipped SVG file. @param {string} text */
export function innerSvg(text) {
  const open = text.indexOf('>', text.indexOf('<svg'));
  const close = text.lastIndexOf('</svg>');
  return open < 0 || close < open ? '' : text.slice(open + 1, close).trim();
}

/** Glyph name -> inner SVG markup, read once from the release. */
export const GLYPH_MARKUP = Object.freeze(Object.fromEntries(GLYPHS.map((g) => [g, innerSvg(readFileSync(fileURLToPath(new URL(`bubble-${g}.svg`, ICON_DIR)), 'utf8'))])));

/** A stored glyph name, or the default for anything unknown. @param {unknown} name */
export function glyphOf(name) {
  return typeof name === 'string' && GLYPHS.includes(name) ? name : DEFAULT_GLYPH;
}

/** "#rrggbb" lower-cased from "#rrggbb" or "rrggbb", else null. @param {unknown} v */
export function hexColour(v) {
  if (typeof v !== 'string') return null;
  const m = /^#?([0-9a-f]{6})$/i.exec(v.trim());
  return m ? '#' + m[1].toLowerCase() : null;
}

/** @param {string} hex */
function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** WCAG contrast ratio of two "#rrggbb" colours. @param {string} a @param {string} b */
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** White or ink, whichever contrasts more; null when neither reaches 4.5:1. @param {string} accent */
export function onAccent(accent) {
  const w = contrast(accent, WHITE);
  const k = contrast(accent, INK.toLowerCase());
  const best = w >= k ? WHITE : INK;
  return Math.max(w, k) >= MIN_CONTRAST ? best : null;
}

/** The accent as text on the widget surface: itself when readable, else ink. @param {string} accent */
export function accentText(accent) {
  return contrast(accent, WIDGET_SURFACE) >= MIN_CONTRAST ? accent : INK;
}

/** GET /api/appearance-options. */
export function appearanceOptions() {
  return {
    accents: [...ACCENTS], positions: [...POSITIONS], default_accent: DEFAULT_ACCENT, default_position: DEFAULT_POSITION,
    icons: { ...GLYPH_MARKUP }, default_icon: DEFAULT_GLYPH,
  };
}
