// Small DOM helpers shared by the launcher and the panel. Styles are adopted
// stylesheets; a <style> element is the fallback only where constructed
// sheets are unsupported. Nothing here writes a style attribute from markup.

/**
 * @param {string} tag
 * @param {string} [cls]
 * @param {Record<string,string>} [attrs]
 * @returns {HTMLElement}
 */
export function el(tag, cls, attrs) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (attrs) for (const k of Object.keys(attrs)) node.setAttribute(k, attrs[k]);
  return node;
}

/**
 * @param {ShadowRoot} root
 * @param {string} css
 */
export function adoptCss(root, css) {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
    return;
  } catch {
    // Constructed stylesheets unsupported: fall back to a <style> element.
  }
  const style = document.createElement('style');
  style.textContent = css;
  root.appendChild(style);
}

/** @param {unknown} v @returns {v is string} */
export function isHex6(v) {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
}

/** Runs fn once the document has a body (the snippet may sit in <head>;). */
export function whenBody(fn) {
  if (document.body) { fn(); return; }
  document.addEventListener('DOMContentLoaded', () => fn(), { once: true });
}
