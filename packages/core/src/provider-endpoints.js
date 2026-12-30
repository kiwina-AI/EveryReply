// The modules allowed to call a plain fetch: each talks to a fixed
// provider endpoint or an address the operator configured, never to a visitor's
// or a website's address. Every other outbound read goes through fetchPublic.

/** Source files (relative to the repository) permitted to call fetch directly. */
export const PLAIN_FETCH_CALLERS = Object.freeze([
  'packages/core/src/llm-providers.js',
  'packages/core/src/prices.js',
  'packages/core/src/turnstile-verify.js',
]);

/** Default provider endpoints. */
export const PROVIDER_ENDPOINTS = Object.freeze({
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  cloudflare: 'https://api.cloudflare.com/client/v4',
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  ssoGoogleDiscovery: 'https://accounts.google.com/.well-known/openid-configuration',
  ssoMicrosoftDiscovery: 'https://login.microsoftonline.com/{tenant}/v2.0/.well-known/openid-configuration',
});
