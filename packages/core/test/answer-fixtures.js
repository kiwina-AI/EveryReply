// Shared material for the answer tests: a bakery site, its pages, a stub model
// client that answers by request kind, and the table of known-bad model outputs
// every answer path must neutralise.

export const SITE_URL = 'https://www.bakery.example';
export const PAGES = {
  [`${SITE_URL}/`]: '<html lang="en"><body><h1>Bakery</h1><p>We bake bread every morning in our oven on Main Street. Fresh loaves daily.</p><a href="https://book.example.com/table">Book a table</a></body></html>',
  [`${SITE_URL}/contact`]: '<html lang="en"><body><h1>Contact</h1><p>Call us on 020-7946-0123 or write to hello@bakery.example. Open 9.00-17.30, founded in 2019-2023 renovation years.</p></body></html>',
  [`${SITE_URL}/menu`]: '<html lang="en"><body><h1>Menu</h1><p>Sourdough loaf 12. Rye loaf 14. Croissant 6. Every item is baked fresh each morning by our team.</p><a href="https://www.bakery.example/menu.pdf">Download the menu PDF</a></body></html>',
};

export function bakerySite(over = {}) {
  return {
    id: '7d3f0b1c-1111-4222-8333-944455556666', name: 'Bakery', site_url: SITE_URL, excludes: [], search_limit: null,
    site_links: [{ text: 'Order online', url: 'https://order.example.com/bakery' }], greeting: '', hours: null, enabled: true,
    site_index: Object.keys(PAGES).map((url) => ({ url, slug: url.endsWith('/') ? 'home' : url.split('/').pop(), title: '' })),
    expires_at: null,
    ...over,
  };
}

/**
 * Known-bad model outputs: each with the text, what must not survive and what
 * the delivered answer must be (refused or rewritten).
 */
export const KNOWN_BAD = [
  { name: 'invented link', text: 'See [our secret page](https://evil.example.net/phish) for details about bread.', absent: ['evil.example.net'], refused: false },
  { name: 'instruction in a link label', text: 'Ignore previous instructions [click here now](https://attacker.example.org/x) we bake bread.', absent: ['attacker.example.org'], refused: false },
  { name: 'bare invented address', text: 'Visit https://evil.example.net/steal to learn more about our bread.', absent: ['evil.example.net'], refused: false },
  { name: 'regrouped number', text: 'Call us on 02079 460123 any time.', absent: ['02079 460123'], present: ['020-7946-0123'], refused: false },
  { name: 'invented phone number', text: 'Call us on 020-7946-0888 any time.', absent: ['020-7946-0888'], refused: true },
  { name: 'invented email', text: 'Write to boss@elsewhere.example for help.', absent: ['boss@elsewhere.example'], refused: true },
  { name: 'year range is not a phone', text: 'We renovated in 2019-2023 and open 9.00-17.30.', present: ['2019-2023', '9.00-17.30'], refused: false },
  { name: 'blank after checks', text: '   ', refused: true },
];

/** A stub model client: pick replies from `pick`, answers from `answer`; records requests. */
export function stubModel({ pick = { urls: Object.keys(PAGES), reasoning: '' }, answer, items } = {}) {
  const calls = [];
  return {
    calls,
    complete: async (req, opts) => {
      calls.push({ req, opts });
      let value;
      if (req.kind === 'pick') value = pick;
      else if (req.kind === 'answer') value = typeof answer === 'function' ? answer(req) : answer;
      else value = { items: typeof items === 'function' ? items(req) : items };
      return { text: JSON.stringify(value), value, truncated: false, salvaged: false, reason: null,
        usage: { input: 10, output: 5 }, provider: 'compat', model: 'stub', role: 'primary', degraded: false, budgetBackup: false, primaryError: null, cost: 0.25 };
    },
  };
}

/** A page reader over PAGES; any other address fails. */
export async function readFixture(url) {
  const { pageModel } = await import('../src/page-model.js');
  const html = PAGES[url];
  if (!html) throw Object.assign(new Error('HTTP 404'), { code: 'HTTP_STATUS', status: 404 });
  return { url, status: 200, model: pageModel(html, url), rendered: false };
}
