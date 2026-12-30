// Page titles and descriptions per screen, from the strings table.
const PREFIX = { site: 'overview', settings: 'website-settings', install: 'install', demo: 'preview', appearance: 'appearance',
  hours: 'hours', pages: 'pages', knowledge: 'knowledge', answers: 'answers', chats: 'chats', provider: 'provider',
  limits: 'limits', security: 'security', keys: 'keys', password: 'account', system: 'system' };

/** @param {string} screen */
export function meta(screen) {
  const p = 'console.' + PREFIX[screen] + '.page-head.';
  return { title: p + 'title', desc: p + 'description' };
}
