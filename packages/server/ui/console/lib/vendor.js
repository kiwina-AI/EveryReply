// Loads the classic-script libraries the console vendors (pell ships only a UMD
// build). Each loads once, from 'self' under the console's CSP.
const loads = new Map();

/** Resolves with window[name] once /vendor/... has run. */
export function classicScript(src, name) {
  if (!loads.has(src)) {
    loads.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve(window[name]);
      s.onerror = () => reject(new Error(src));
      document.head.appendChild(s);
    }));
  }
  return loads.get(src);
}

/** pell, the answer editor. */
export const loadPell = () => classicScript(new URL('../../../vendor/pell/pell.min.js', import.meta.url).href, 'pell');
