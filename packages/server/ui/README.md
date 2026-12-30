# Console browser modules

`serve.js` (Node only) is what the server uses: `consoleDocument({ https })` returns the body and headers for `GET /` (a CSP carrying the hash of the one inline script), and `consoleStatic(path)` maps `/ui/...`, `/core/src/strings.js`, `/core/src/answer-links.js`, `/core/src/escape.js`, `/core/strings.json` and `/vendor/...` to files, refusing everything else.

Words reach the browser as the ES module `/core/src/strings.js`, which imports `/core/strings.json` (packages/core/strings.json).

Assets served from `assets/`: `brand/kiwina-mark-44.png`, `brand/google-mark.svg`, `brand/microsoft-mark.svg`, and the `icons/console-*.svg` and `icons/bubble-*.svg` icons (Lucide shapes and the product's own drawings).

Third-party code served to the browser, for NOTICE:

- lit-html (BSD-3-Clause), `/vendor/lit-html/`
- pell (MIT), `/vendor/pell/pell.min.js`
- turndown (MIT), `/vendor/turndown/turndown.browser.es.js`
- @melloware/coloris (MIT), `/vendor/coloris/esm/coloris.js` and `/vendor/coloris/coloris.css`
