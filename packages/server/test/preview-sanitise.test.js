// The previewed-page stripper: one case per rule, the attribute allow-list run
// over every URL-bearing HTML attribute, innocent content kept, linear time, and
// a property over hostile markup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parse } from 'parse5';
import { sanitisePreview, UNLOCK_CSS } from '../src/preview/sanitise.js';
import { runsCode, srcsetUrls, URL_ATTRIBUTES } from '../src/preview/attributes.js';
import { timed, meetsBound } from '../../core/test/helpers/timing.js';

const O = { base: 'https://shop.example.com/landed/', widgetUrl: 'https://er.example.com/widget.js?tenant=s&pa=a.b' };
const clean = (html) => sanitisePreview(html, O);

/** Every element of a document, template contents included. */
function elements(html) {
  const out = [];
  const stack = [parse(html)];
  while (stack.length) {
    const n = stack.pop();
    if (n.tagName) out.push(n);
    for (const c of n.childNodes ?? []) stack.push(c);
    if (n.content) stack.push(n.content);
  }
  return out;
}
const fullName = (a) => (a.prefix ? `${a.prefix}:${a.name}` : a.name).toLowerCase();
const localName = (a) => a.name.toLowerCase().split(':').pop();
const ANIM = new Set(['animate', 'set', 'animatemotion', 'animatetransform', 'animatecolor']);
const ours = (el) => el.attrs.some((a) => a.name === 'data-preview') || el.tagName === 'base';

/** Nothing executable survives: no script but ours, no handler, no address that runs code. */
function assertInert(out) {
  for (const el of elements(out)) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'script') assert.ok(ours(el), 'only the injected widget script');
    assert.ok(!['iframe', 'object', 'embed', 'frame', 'frameset', 'portal', 'handler', 'listener', 'discard', 'noscript', 'applet', 'param'].includes(tag), tag);
    for (const a of el.attrs) {
      assert.ok(!localName(a).startsWith('on'), `handler ${fullName(a)}`);
      assert.ok(!['srcdoc', 'referrerpolicy', 'ping'].includes(localName(a)), fullName(a));
      if (URL_ATTRIBUTES.has(localName(a))) {
        const urls = localName(a).endsWith('srcset') ? srcsetUrls(a.value) : [a.value];
        assert.ok(!urls.some(runsCode), `${tag} ${fullName(a)}=${a.value}`);
      }
      if (ANIM.has(tag) && ['to', 'from', 'by', 'values'].includes(localName(a))) assert.ok(!a.value.split(';').some(runsCode), a.value);
    }
  }
}

test('rule 1: script and SVG handler elements go, an unclosed script cuts the rest', () => {
  const out = clean('<p>a</p><SCRIPT>x()</SCRIPT><svg><script>y()</script><handler>z()</handler></svg><p>b</p><script>never closed <p>gone');
  assertInert(out);
  assert.match(out, /<p>a<\/p>/);
  assert.match(out, /<p>b<\/p>/);
  assert.doesNotMatch(out, /gone|x\(\)|y\(\)|z\(\)/);
  assert.match(out, /data-preview="1"/, 'the widget is still injected into a page cut short');
});

test('"<script" inside an attribute value is no cut', () => {
  const out = clean('<p title="a <script> b">kept</p><p>after</p>');
  assert.match(out, /kept/);
  assert.match(out, /<p>after<\/p>/);
});

test('rule 2: noscript tags go and their content stays', () => {
  const out = clean('<noscript><p class="ns">shown</p></noscript>');
  assert.match(out, /<p class="ns">shown<\/p>/);
  assert.doesNotMatch(out, /noscript/);
});

test('rule 3: every handler goes however it is separated or quoted', () => {
  for (const tag of ['<img src=x onerror=alert(1)>', '<img src=x/onerror=alert(1)>', '<img/onerror="alert(1)"src=x>',
    "<b ONCLICK='a()'>b</b>", '<svg><rect onbegin=a()></rect></svg>', '<div\tonmouseover\n=\na()>d</div>']) assertInert(clean(tag));
});

test('rule 4: addresses that run code become "#"', () => {
  const hostile = ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', '&#106;avascript:alert(1)', '&#x6A&#x61vascript:a()',
    'java&Tab;script:a()', 'java&NewLine;script:a()', 'javascript&colon;a()', '  \u0001javascript:a()', 'vbscript:msgbox',
    'data:text/html;base64,PHNjcmlwdD4=', 'data:image/svg+xml,<svg onload=a()>', 'DATA:,x'];
  for (const v of hostile) {
    for (const attr of ['href', 'src', 'action', 'formaction', 'data', 'poster', 'srcset', 'cite', 'background', 'xlink:href']) {
      const out = clean(`<a ${attr}="${v.replace(/"/g, '&quot;')}">x</a><svg><a ${attr}="${v.replace(/"/g, '&quot;')}"></a></svg>`);
      assertInert(out);
    }
  }
  assert.match(clean('<img srcset="a.png 1x, javascript:a() 2x">'), /srcset="#"/);
  assert.match(clean('<img src="data:image/png;base64,AAAA">'), /src="data:image\/png;base64,AAAA"/, 'a raster data image stays');
  assert.match(clean('<img srcset="data:image/webp;base64,AA, b.png 2x">'), /srcset="data:image\/webp;base64,AA, b.png 2x"/);
});

test('rule 4: SVG animation values are judged one by one', () => {
  const out = clean('<svg><a><animate attributeName="href" values="https://a.example.com;javascript:a()"/><set attributeName="href" to="javascript:a()"/></a></svg>');
  assertInert(out);
});

test('rules 5 to 7, 9 and 11: srcdoc, refresh, base, nested documents and referrer policy go', () => {
  const out = clean('<head><base href="https://evil.example.com/"><meta http-equiv="Refresh" content="0;url=https://x.example.com">'
    + '<meta name="referrer" content="unsafe-url"><meta http-equiv="referrer" content="x"></head><body>'
    + '<iframe srcdoc="<script>a()</script>" src="https://x.example.com"><p>fallback</p></iframe>'
    + '<object data="https://x.example.com/a.svg"><param name="movie" value="https://x.example.com/a.swf"><b>obj</b></object><embed src="a.swf"><portal src="x"></portal>'
    + '<frameset><frame src="x"></frameset><img src="a.png" referrerpolicy="unsafe-url"></body>');
  assertInert(out);
  assert.doesNotMatch(out, /evil\.example\.com|Refresh|unsafe-url|srcdoc/);
  assert.match(out, /<p>fallback<\/p>/, 'iframe fallback content stays');
  assert.match(out, /<b>obj<\/b>/, 'object fallback content stays');
  assert.equal((out.match(/<base /g) ?? []).length, 1, 'only the injected base');
});

test('rule 8: every target becomes _blank', () => {
  assert.match(clean('<a href="/x" target="_self">x</a><form target="_top"></form>'), /target="_blank"[^>]*>x<\/a><form target="_blank">/);
});

test('rule 10: an animation may not name a handler or referrerpolicy', () => {
  for (const name of ['onclick', 'xlink:onload', 'referrerpolicy', 'a b', '<x>']) {
    assert.match(clean(`<svg><set attributeName="${name}" to="1"/></svg>`), /attributeName="#"/, name);
  }
  assert.match(clean('<svg><animate attributeName="opacity" from="0" to="1"/></svg>'), /attributeName="opacity"/);
  assert.doesNotMatch(clean('<svg><listener event="click"/><discard/></svg>'), /listener|discard/);
});

test('links are inert, the glass sits under the widget, scrolling is unlocked', () => {
  const out = clean('<html><head><title>t</title></head><body style="overflow:hidden"><a href="/a" tabindex="3">a</a></body></html>');
  assert.match(out, /<a href="\/a" tabindex="-1" rel="noopener noreferrer">a<\/a>/);
  assert.ok(out.indexOf('<base href="https://shop.example.com/landed/" target="_blank"><style>' + UNLOCK_CSS) > 0, 'base and stylesheet open the head');
  assert.match(out, /<div aria-hidden="true" style="position:fixed!important;inset:0!important[^"]*z-index:2147483646!important[^"]*"><\/div><script src="https:\/\/er\.example\.com\/widget\.js\?tenant=s&amp;pa=a\.b" data-preview="1" async=""><\/script><\/body>/);
});

test('innocent content comes back unedited', () => {
  const out = clean('<title>Click onload=here to win</title><p data-x="1" class="c" title="Use onclick=save">Text with onerror=x and /onload= in it</p>'
    + '<a href="https://shop.example.com/on/click=1">link</a><img src="https://shop.example.com/i.png" alt="pic" srcset="a.png 1x, b.png 2x">');
  for (const s of ['Click onload=here to win', 'title="Use onclick=save"', 'Text with onerror=x and /onload= in it',
    'href="https://shop.example.com/on/click=1"', 'srcset="a.png 1x, b.png 2x"', 'data-x="1"', 'alt="pic"']) assert.ok(out.includes(s), s);
});

test('the allow-list is run over every URL-bearing HTML attribute on standard and custom elements', () => {
  const urlAttributes = ['href', 'src', 'action', 'formaction', 'data', 'srcset', 'imagesrcset', 'poster', 'cite', 'background',
    'longdesc', 'lowsrc', 'dynsrc', 'codebase', 'classid', 'archive', 'profile', 'manifest', 'icon', 'ping', 'usemap', 'itemtype',
    'itemid', 'xml:base', 'xlink:href', 'attributionsrc', 'srcdoc', 'formtarget'];
  const tags = ['a', 'area', 'img', 'input', 'button', 'form', 'video', 'audio', 'source', 'track', 'link', 'blockquote', 'q', 'del',
    'ins', 'body', 'table', 'td', 'html', 'head', 'object', 'applet', 'menuitem', 'image', 'x-widget', 'my-card'];
  for (const tag of tags) {
    for (const attr of urlAttributes) {
      for (const v of ['javascript:a()', '&#x6a;avascript:a()', 'data:text/html,x']) {
        const out = clean(`<${tag} ${attr}="${v}">x</${tag}><svg><a ${attr}="${v}"></a><use ${attr}="${v}"/></svg>`);
        assertInert(out);
        for (const el of elements(out)) {
          for (const a of el.attrs) assert.ok(!(fullName(a) === attr && /javascript|data:text/i.test(a.value)), `${tag} ${attr} kept ${a.value}`);
        }
      }
    }
  }
});

test('processing stays linear on pages of many unclosed tags', () => {
  for (const unit of ['<div>', '<b>', '<a href=x>', '<table><tr><td>', '<iframe>', '<svg>']) {
    const big = unit.repeat(40000);
    assertInert(clean(big) ?? '');
    assert.equal(meetsBound(() => { const ms = timed(() => clean(big)); return ms < 8000 ? '' : `${unit} took ${Math.round(ms)} ms`; }, 2), '');
  }
});

test('property: hostile markup never yields anything executable', () => {
  const piece = fc.constantFrom('<script>', '</script>', '<scr', 'ipt>', '<img src=x onerror=a()>', '<svg>', '</svg>', '<math>',
    '<style>', '</style>', '<noscript>', '</noscript>', '<iframe>', '</iframe>', '<template>', '</template>', '<a href="',
    'javascript:a()', '">', '<!--', '-->', '<textarea>', '<title>', '</title>', '<object data=', '<set attributeName=onclick to=1>',
    '<animate attributeName=href values="javascript:a()">', '<form><input formaction=javascript:a()>', '&#106;', '<x-y on=1>', ' ', 'text');
  fc.assert(fc.property(fc.array(piece, { maxLength: 40 }), (parts) => {
    const out = clean(parts.join(''));
    if (out !== null) assertInert(out);
  }), { numRuns: 400 });
});

test('every link and image-map area the preview keeps opens with no opener and no referrer', async () => {
  const { sanitisePreview: clean } = await import('../src/preview/sanitise.js');
  const html = '<html><body><a href="https://www.bakery.example/a" rel="opener">A</a><a href="/b">B</a><map name="m"><area href="https://x.example/" rel="opener" shape="rect" coords="0,0,1,1"></map>'
    + '<svg><a href="https://x.example/s">S</a></svg></body></html>';
  const out = clean(html, { base: 'https://www.bakery.example/', widgetUrl: 'https://er.example.com/widget.js' });
  const text = typeof out === 'string' ? out : out.html;
  const tags = text.match(/<(a|area)\b[^>]*>/g) ?? [];
  assert.ok(tags.length >= 3, 'no link kept');
  for (const tag of tags) {
    if (/<a\b/.test(tag) && !/href=/.test(tag)) continue;
    assert.match(tag, /rel="noopener noreferrer"/, tag);
    assert.doesNotMatch(tag, /rel="opener"/, tag);
  }
});
