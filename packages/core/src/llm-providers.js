// Wire adapters for the four providers. Each returns text, usage and truncation,
// or throws an LlmError whose message was redacted when built. Replies are
// read through the capped reader (8 MiB). fetch is injected; this module is on
// the plain-fetch allow-list in provider-endpoints.js.
import { readCapped, decodeText } from './read-capped.js';
import { LlmError, LLM_CODES } from './llm-error.js';
import { ACCOUNT } from './render.js';
import { t } from './strings.js';
import { cutText } from './cut.js';

export const REPLY_CAP = 8 * 1024 * 1024;
const ERROR_BODY_CHARS = 400;
const ANTHROPIC_VERSION = '2023-06-01';
// Instructions to the model (not product copy).
const JSON_ONLY = 'Reply with JSON only - no prose, no code fences.';
const ONE_OBJECT = 'Reply with ONE JSON object and nothing else - no prose, no code fences.';

/**
 * @typedef {{system:string, user:string, schema?:object|null, effort?:string|null,
 *   maxTokens?:number|null}} LlmRequest
 * @typedef {{text:string, usage:{input:number, output:number}|null,
 *   truncated:boolean, reason:string|null}} LlmReply
 * @typedef {(url:string, init:any) => Promise<any>} FetchFn
 */

/** @param {string} provider */
export function labelOf(provider) {
  return t(`console.provider.name.${provider}`);
}

/** The compat and cloudflare suffix naming the schema's keys and types. */
export function keysSuffix(schema) {
  const props = schema && typeof schema === 'object' ? /** @type {any} */ (schema).properties ?? {} : {};
  const parts = Object.entries(props).map(([k, v]) => `"${k}" (${(v && v.type) || 'any'})`);
  return parts.length ? `${ONE_OBJECT} Keys: ${parts.join(', ')}.` : ONE_OBJECT;
}

/** @param {any} usage @param {string} inKey @param {string} outKey */
function usageOf(usage, inKey, outKey) {
  if (!usage || typeof usage !== 'object') return null;
  const i = Number(usage[inKey]), o = Number(usage[outKey]);
  if (!Number.isFinite(i) && !Number.isFinite(o)) return null;
  return { input: Number.isFinite(i) && i > 0 ? Math.floor(i) : 0, output: Number.isFinite(o) && o > 0 ? Math.floor(o) : 0 };
}

/**
 * A request body as JSON a provider accepts: every string in it well-formed UTF-16, a lone
 * surrogate (a page or a title cut inside a character) becoming U+FFFD. JSON.stringify
 * writes a lone surrogate as an escape that providers refuse as invalid JSON.
 * @param {unknown} body
 */
export function wellFormedJson(body) {
  return JSON.stringify(body, (_k, v) => (typeof v === 'string' ? v.toWellFormed() : v));
}

/**
 * POST JSON and read the reply under the cap. A non-2xx status becomes
 * "{label} {status}: {body}" redacted; an unreadable body has no status.
 * @param {FetchFn} fetch @param {string} provider @param {string} url
 * @param {Record<string,string>} headers @param {object} body @param {AbortSignal} signal
 */
async function postJson(fetch, provider, url, headers, body, signal) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: wellFormedJson(body),
    signal,
  });
  let raw = '';
  try {
    const r = await readCapped(res.body, { cap: REPLY_CAP, mode: 'refuse' });
    raw = decodeText(r.bytes);
  } catch {
    // the reply was too large, corrupt or cut off; it has no usable status
    throw new LlmError(t('api.error.llm.no-output'), { status: null, provider });
  }
  if (!res.ok) {
    const msg = t('api.error.llm.provider-status', { label: labelOf(provider), status: res.status, body: cutText(raw, ERROR_BODY_CHARS) });
    throw new LlmError(msg, { status: res.status, provider, reason: cutText(raw, ERROR_BODY_CHARS) });
  }
  try { return JSON.parse(raw); } catch {
    // a 2xx reply that is not JSON is malformed, which counts as an outage
    throw new LlmError(t('api.error.llm.no-output'), { status: null, provider });
  }
}

/** @param {FetchFn} fetch @param {import('./llm-config.js').Target} tg @param {LlmRequest} req @param {AbortSignal} signal @returns {Promise<LlmReply>} */
export async function callAnthropic(fetch, tg, req, signal) {
  /** @type {any} */
  const body = {
    model: tg.model,
    max_tokens: req.maxTokens ?? 8000,
    system: req.system,
    messages: [{ role: 'user', content: req.user }],
  };
  const oc = {};
  if (req.effort) oc.effort = req.effort;
  if (req.schema) oc.format = { type: 'json_schema', schema: req.schema };
  if (Object.keys(oc).length) body.output_config = oc;
  const j = await postJson(fetch, 'anthropic', `${tg.baseUrl}/v1/messages`,
    { 'x-api-key': tg.key ?? '', 'anthropic-version': ANTHROPIC_VERSION }, body, signal);
  if (j?.stop_reason === 'refusal') {
    throw new LlmError(t('api.error.llm.refusal'), { code: LLM_CODES.REFUSAL, status: 200, outage: false, provider: 'anthropic' });
  }
  const text = Array.isArray(j?.content) ? j.content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('') : '';
  if (!text.trim()) throw new LlmError(t('api.error.llm.no-output'), { status: null, provider: 'anthropic' });
  return { text, usage: usageOf(j.usage, 'input_tokens', 'output_tokens'), truncated: j.stop_reason === 'max_tokens', reason: j.stop_reason === 'max_tokens' ? 'max_tokens' : null };
}

const RETRYABLE_400 = /(unknown|unsupported|unrecognized|invalid)[\s_-]*(parameter|field)/i;

/** @param {FetchFn} fetch @param {import('./llm-config.js').Target} tg @param {LlmRequest} req @param {AbortSignal} signal @returns {Promise<LlmReply>} */
export async function callOpenAI(fetch, tg, req, signal) {
  const instructions = req.schema ? `${req.system}\n\n${JSON_ONLY}` : req.system;
  /** @type {any} */
  const body = { model: tg.model, instructions, input: req.user, max_output_tokens: req.maxTokens ?? 8000 };
  if (req.schema) body.text = { format: { type: 'json_schema', name: 'reply', strict: true, schema: req.schema } };
  const headers = { authorization: `Bearer ${tg.key ?? ''}` };
  const url = `${tg.baseUrl}/responses`;
  let j;
  try {
    j = await postJson(fetch, 'openai', url, headers, body, signal);
  } catch (err) {
    if (!(err instanceof LlmError) || err.status !== 400 || !RETRYABLE_400.test(err.reason ?? '')) throw err;
    j = await postJson(fetch, 'openai', url, headers, { model: tg.model, input: `${instructions}\n\n${req.user}` }, signal);
  }
  let text = typeof j?.output_text === 'string' ? j.output_text : '';
  if (!text && Array.isArray(j?.output)) {
    text = j.output.flatMap((o) => (Array.isArray(o?.content) ? o.content : []))
      .map((c) => (typeof c?.text === 'string' ? c.text : '')).join('');
  }
  const incomplete = j?.status === 'incomplete';
  const reason = incomplete ? String(j?.incomplete_details?.reason ?? 'incomplete') : null;
  if (!text.trim()) {
    throw new LlmError(t('api.error.llm.no-output-reason', { reason: reason ?? String(j?.status ?? 'empty') }), { status: null, provider: 'openai' });
  }
  return { text, usage: usageOf(j.usage, 'input_tokens', 'output_tokens'), truncated: incomplete, reason };
}

/** @param {FetchFn} fetch @param {import('./llm-config.js').Target} tg @param {LlmRequest} req @param {AbortSignal} signal @returns {Promise<LlmReply>} */
export async function callCompat(fetch, tg, req, signal) {
  const system = req.schema ? `${req.system}\n\n${keysSuffix(req.schema)}` : req.system;
  /** @type {any} */
  const body = {
    model: tg.model,
    messages: [{ role: 'system', content: system }, { role: 'user', content: req.user }],
    max_tokens: req.maxTokens ?? 4000,
  };
  if (req.schema) body.response_format = { type: 'json_object' };
  const headers = tg.key ? { authorization: `Bearer ${tg.key}` } : {};
  const j = await postJson(fetch, tg.provider, `${tg.baseUrl}/chat/completions`, headers, body, signal);
  const choice = Array.isArray(j?.choices) ? j.choices[0] : null;
  const text = typeof choice?.message?.content === 'string' ? choice.message.content : '';
  if (!text.trim()) throw new LlmError(t('api.error.llm.no-output'), { status: null, provider: tg.provider });
  const truncated = choice?.finish_reason === 'length';
  return { text, usage: usageOf(j.usage, 'prompt_tokens', 'completion_tokens'), truncated, reason: truncated ? 'length' : null };
}

/** A Cloudflare account identifier as one path segment: letters and digits only, else empty. @param {unknown} account */
export function accountSegment(account) {
  const a = String(account ?? '');
  return ACCOUNT.test(a) ? a : '';
}

/** A model name as URL path segments: each encoded, and a dot segment never climbs the path. @param {unknown} model */
export function modelPath(model) {
  return String(model ?? '').split('/').map((seg) => (seg === '.' || seg === '..' ? '' : seg.replace(/[^A-Za-z0-9@._~:-]/g, (c) => encodeURIComponent(c)))).join('/');
}

/** @param {FetchFn} fetch @param {import('./llm-config.js').Target} tg @param {LlmRequest} req @param {AbortSignal} signal @returns {Promise<LlmReply>} */
export async function callCloudflare(fetch, tg, req, signal) {
  const system = req.schema ? `${req.system}\n\n${keysSuffix(req.schema)}` : req.system;
  const body = {
    messages: [{ role: 'system', content: system }, { role: 'user', content: req.user }],
    max_tokens: req.maxTokens ?? 4000,
  };
  const url = `${tg.baseUrl}/accounts/${accountSegment(tg.account)}/ai/run/${modelPath(tg.model)}`;
  const j = await postJson(fetch, 'cloudflare', url, { authorization: `Bearer ${tg.key ?? ''}` }, body, signal);
  if (j?.success === false) {
    const reasons = Array.isArray(j.errors) ? j.errors.map((e) => String(e?.message ?? e?.code ?? '')).filter(Boolean).join('; ') : '';
    throw new LlmError(t('api.error.llm.workers-ai-declined', { reasons }), { status: 200, outage: false, provider: 'cloudflare' });
  }
  const r = j?.result?.response;
  const text = typeof r === 'string' ? r : (r === undefined || r === null ? '' : JSON.stringify(r));
  if (!text.trim()) throw new LlmError(t('api.error.llm.workers-ai-no-output'), { status: null, provider: 'cloudflare' });
  return { text, usage: usageOf(j?.result?.usage, 'prompt_tokens', 'completion_tokens'), truncated: false, reason: null };
}

export const ADAPTERS = Object.freeze({
  anthropic: callAnthropic,
  openai: callOpenAI,
  deepseek: callCompat,
  compat: callCompat,
  cloudflare: callCloudflare,
});
