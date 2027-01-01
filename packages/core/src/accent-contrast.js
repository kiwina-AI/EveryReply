// The foreground drawn on a widget accent, one rule for the widget and for the console's preview of it:
// white or ink, whichever contrasts more with the accent (WCAG 2.1 contrast).

export const WHITE = '#ffffff';
export const INK = '#14181F';
export const MIN_CONTRAST = 4.5;

/** @param {string} hex "#rrggbb" */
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

/** White or ink, whichever contrasts more with the accent. @param {string} accent "#rrggbb" */
export function bestOn(accent) {
  return contrast(accent, WHITE) >= contrast(accent, INK.toLowerCase()) ? WHITE : INK;
}
