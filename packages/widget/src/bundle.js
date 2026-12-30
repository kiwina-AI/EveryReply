// Joins the widget's browser modules into one classic script, at serve time and
// without a build step. It accepts only the module shapes the widget uses (named
// imports from relative paths, `export` on declarations) and refuses anything else.
// Runtime-neutral: the caller supplies readText(url) for its platform.

const IMPORT = /^import\s*\{([^}]*)\}\s*from\s*'(\.{1,2}\/[^']+)';[ \t]*$/gm;
const ANY_IMPORT = /^\s*import[\s{*'"(]/m;
const EXPORT_DECL = /^export\s+(?:async\s+function\*?|function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm;
const OTHER_EXPORT = /^\s*export\s+(?!(?:async\s+function|function|const|let|class)\s)/m;

/**
 * @param {string} entryUrl absolute URL of the entry module
 * @param {(url: string) => Promise<string>} readText
 * @returns {Promise<{modules: Array<{url:string, id:string, code:string}>, entryId: string}>}
 */
export async function collectModules(entryUrl, readText) {
  /** @type {Map<string, {url:string, id:string, code:string}>} */
  const done = new Map();
  const visiting = new Set();
  const order = [];

  async function visit(url) {
    if (done.has(url)) return done.get(url).id;
    if (visiting.has(url)) throw new Error(`bundle: import cycle at ${url}`);
    visiting.add(url);
    let src = await readText(url);
    const deps = [];
    src = src.replace(IMPORT, (m, names, rel) => { deps.push({ names, url: new URL(rel, url).href }); return ''; });
    if (ANY_IMPORT.test(src)) throw new Error(`bundle: unsupported import in ${url}`);
    if (OTHER_EXPORT.test(src)) throw new Error(`bundle: unsupported export in ${url}`);
    const exported = [];
    src = src.replace(EXPORT_DECL, (m, name) => { exported.push(name); return m.replace(/^export\s+/, ''); });
    const head = [];
    for (const d of deps) {
      const depId = await visit(d.url);
      const binds = d.names.split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
        const m = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(s);
        if (!m) throw new Error(`bundle: unsupported binding ${s} in ${url}`);
        return m[2] ? `${m[1]}: ${m[2]}` : m[1];
      });
      head.push(`const { ${binds.join(', ')} } = ${depId};`);
    }
    const id = `__m${order.length}`;
    const code = `const ${id} = (function () {\n${head.join('\n')}\n${src}\nreturn { ${exported.join(', ')} };\n})();`;
    const mod = { url, id, code };
    visiting.delete(url);
    done.set(url, mod);
    order.push(mod);
    return id;
  }

  const entryId = await visit(entryUrl);
  return { modules: order, entryId };
}

/** Keys passed to t('...') in the bundled code, found by search. */
export function textKeys(code) {
  const keys = new Set();
  for (const m of code.matchAll(/\bt\(\s*'([a-z0-9][a-z0-9.-]*)'/g)) keys.add(m[1]);
  for (const m of code.matchAll(/\?\s*'(widget\.[a-z0-9.-]+)'\s*:\s*'(widget\.[a-z0-9.-]+)'/g)) { keys.add(m[1]); keys.add(m[2]); }
  return [...keys].sort();
}

/**
 * The widget source as served after the configuration line.
 * @param {string} entryUrl
 * @param {(url: string) => Promise<string>} readText
 * @param {(key: string) => string} text resolves a the strings table key
 * @returns {Promise<string>}
 */
export async function bundleWidget(entryUrl, readText, text) {
  const { modules, entryId } = await collectModules(entryUrl, readText);
  const body = modules.map((m) => m.code).join('\n');
  const table = {};
  for (const k of textKeys(body)) table[k] = text(k);
  const json = JSON.stringify(table).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const out = `(function () {\n'use strict';\nconst __ER_TEXT__ = ${json};\n${body}\n${entryId}.main();\n})();\n`;
  // The source never carries a closing script tag: `</script` is written
  // `<\/script`, which means the same inside strings, regular expressions and comments.
  return out.replace(/<\/(script)/gi, '<\\/$1');
}
