// The attribute allow-list of the previewed page and the judgement of an
// address that runs code (rule 4 of the stripper). An attribute not named
// here is dropped; an address attribute is kept only when it runs no code.

/** Address attributes judged by runsCode (namespace prefixes are ignored). */
export const URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'formaction', 'data', 'srcset', 'imagesrcset',
  'poster', 'cite', 'background', 'usemap']);
export const SRCSET_ATTRIBUTES = new Set(['srcset', 'imagesrcset']);
export const ANIMATION_VALUES = new Set(['to', 'from', 'by', 'values']);
export const ANIMATION_TAGS = new Set(['animate', 'set', 'animatemotion', 'animatetransform', 'animatecolor']);

const HTML = `abbr accept accept-charset accesskey align alink alt as autocapitalize autocomplete autoplay axis
 bgcolor blocking border cellpadding cellspacing char charoff charset checked class clear color cols colspan
 compact content contenteditable controls coords crossorigin datetime decoding default dir dirname disabled
 download draggable enctype enterkeyhint face fetchpriority for form formenctype formmethod formnovalidate frame
 frameborder headers height hidden high hreflang hspace http-equiv id imagesizes inert inputmode ismap
 itemprop itemref itemscope kind label lang list loading loop low marginheight marginwidth max maxlength media
 method min minlength multiple muted name nohref noshade novalidate nowrap open optimum part pattern placeholder
 playsinline popover popovertarget popovertargetaction preload readonly rel required rev reversed role rows rowspan
 rules scope scrolling selected shadowrootmode shadowrootdelegatesfocus shadowrootclonable shadowrootserializable
 shape size sizes slot span spellcheck srclang start step style summary tabindex target text title translate
 type usemap valign value vlink vspace width wrap xmlns`;

const SVG = `accumulate additive alignment-baseline amplitude attributename attributetype azimuth basefrequency
 baseline-shift baseprofile begin bias calcmode clip clip-path clip-rule clippathunits color-interpolation
 color-interpolation-filters cx cy d diffuseconstant direction display divisor dominant-baseline dur dx dy
 edgemode elevation end exponent fill fill-opacity fill-rule filter filterunits flood-color flood-opacity
 focusable font-family font-size font-size-adjust font-stretch font-style font-variant font-weight fr fx fy
 gradienttransform gradientunits image-rendering in in2 intercept k k1 k2 k3 k4 kernelmatrix kernelunitlength
 keypoints keysplines keytimes lengthadjust letter-spacing lighting-color limitingconeangle marker-end
 marker-mid marker-start markerheight markerunits markerwidth mask mask-type maskcontentunits maskunits mode
 numoctaves offset opacity operator order orient overflow paint-order path pathlength patterncontentunits
 patterntransform patternunits pointer-events points pointsatx pointsaty pointsatz preservealpha
 preserveaspectratio primitiveunits r radius refx refy repeatcount repeatdur restart result rotate rx ry scale
 seed shape-rendering slope spacing specularconstant specularexponent spreadmethod startoffset stddeviation
 stitchtiles stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin
 stroke-miterlimit stroke-opacity stroke-width surfacescale systemlanguage tablevalues targetx targety
 text-anchor text-decoration text-rendering textlength transform transform-origin unicode-bidi vector-effect
 version viewbox visibility word-spacing writing-mode x x1 x2 xchannelselector y y1 y2 ychannelselector z
 xml:lang xml:space xlink:title xmlns:xlink`;

const MATHML = `accent accentunder columnalign columnlines columnspacing columnspan displaystyle encoding fence
 linethickness lspace mathbackground mathcolor mathsize mathvariant maxsize minsize movablelimits rowalign
 rowlines rowspacing rspace scriptlevel separator stretchy symmetric voffset`;

const words = (s) => s.split(/\s+/).filter(Boolean);
/** Every attribute name the previewed page keeps, lower case. */
export const ALLOWED_ATTRIBUTES = new Set([...words(HTML), ...words(SVG), ...words(MATHML), ...URL_ATTRIBUTES,
  ...ANIMATION_VALUES]);
const PLAIN_NAME = /^[a-z][a-z0-9_.-]*$/;
const NEVER = new Set(['srcdoc', 'referrerpolicy', 'ping', 'formtarget', 'is', 'nonce', 'integrity', 'xml:base',
  'attributionsrc', 'itemtype', 'itemid', 'codebase', 'classid', 'archive', 'longdesc', 'lowsrc', 'dynsrc',
  'manifest', 'profile', 'icon', 'autofocus']);

/**
 * Whether an attribute survives on an element. Custom elements (a hyphen in the
 * tag) keep any plain-named attribute that is not a handler or a refused name.
 * @param {string} tag lower case @param {string} name lower case, with any prefix
 */
export function attributeAllowed(tag, name) {
  if (name.startsWith('on') || NEVER.has(name)) return false;
  if (ALLOWED_ATTRIBUTES.has(name)) return true;
  if (/^(aria|data)-[a-z0-9_.:-]+$/.test(name)) return true;
  if (/^xlink:href$/.test(name)) return true;
  return tag.includes('-') && PLAIN_NAME.test(name);
}

// Control characters and spaces a browser ignores in a scheme, removed before judging.
const SPACES = new RegExp('[\\u0000-\\u0020\\u007f-\\u00a0\\u1680\\u180e\\u2000-\\u200f\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]', 'g');
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/avif',
  'image/bmp', 'image/x-icon', 'image/vnd.microsoft.icon']);

/**
 * Whether an address value runs code: javascript: or vbscript:, or a data: URL
 * that is not a raster image. Judged after removing control characters and
 * spaces, as a browser does; the HTML parser has already decoded entities.
 * @param {string} value
 */
export function runsCode(value) {
  const s = String(value).replace(SPACES, '').toLowerCase();
  if (s.startsWith('javascript:') || s.startsWith('vbscript:')) return true;
  if (!s.startsWith('data:')) return false;
  const end = s.search(/[;,]/);
  const type = (end < 0 ? s.slice(5) : s.slice(5, end)).trim();
  return !IMAGE_TYPES.has(type);
}

/**
 * The address candidates of a srcset value, as the browser splits them: an
 * address is a run of non-space characters, descriptors run to the next comma.
 * @param {string} value
 */
export function srcsetUrls(value) {
  const out = [];
  const s = String(value);
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i])) i++;
    if (i >= s.length) break;
    let j = i;
    while (j < s.length && !/\s/.test(s[j])) j++;
    let url = s.slice(i, j);
    i = j;
    if (url.endsWith(',')) url = url.replace(/,+$/, '');
    else {
      let depth = 0;
      while (i < s.length && (s[i] !== ',' || depth > 0)) {
        if (s[i] === '(') depth++;
        else if (s[i] === ')' && depth > 0) depth--;
        i++;
      }
    }
    if (url) out.push(url);
  }
  return out;
}

/** An SVG animation value list runs code when any ;-separated value does. @param {string} value */
export function animationRunsCode(value) {
  return String(value).split(';').some((v) => runsCode(v));
}

/**
 * An attributeName is acceptable when it is a plain attribute name that is not
 * a handler and not referrerpolicy (rule 10).
 * @param {string} value
 */
export function attributeNameAcceptable(value) {
  const v = String(value).trim();
  if (!/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(v)) return false;
  const local = v.includes(':') ? v.slice(v.lastIndexOf(':') + 1) : v;
  return !/^on/i.test(local) && local.toLowerCase() !== 'referrerpolicy';
}
