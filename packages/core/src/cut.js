// The cut of text to a length: at most max code units, never ending inside
// a character written as two (an emoji or any character beyond the first plane).

/** @param {string} s @param {number} max */
export function cutText(s, max) {
  const out = String(s).slice(0, Math.max(0, max));
  return /[\uD800-\uDBFF]$/.test(out) ? out.slice(0, -1) : out;
}
