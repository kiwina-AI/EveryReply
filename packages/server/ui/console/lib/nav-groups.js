// The sidebar groups and their open or closed state. A group closes only when
// its header is clicked; showing a screen opens the group that holds it. The
// state is kept in browser storage per group (er.nav.<group>).
export const GROUPS = [
  ['website', [['site', 'overview'], ['settings', 'website-settings'], ['install', 'widget-installation'], ['demo', 'preview'],
    ['answers', 'curated-answers'], ['chats', 'chats'], ['pages', 'website-pages'], ['knowledge', 'knowledge-base'],
    ['appearance', 'appearance'], ['hours', 'opening-hours']]],
  ['admin', [['provider', 'ai-provider'], ['limits', 'limits'], ['security', 'chat-security'], ['keys', 'api-keys'],
    ['password', 'account'], ['system', 'system']]],
];

/** Store one group's state in the state object and in browser storage. */
export function setGroup(s, g, open) {
  s.ui.groups[g] = open;
  try { localStorage.setItem('er.nav.' + g, open ? '1' : '0'); } catch (err) { s.ui.groups[g] = open; /* storage refused: state holds */ }
}

/** Open the group holding a screen when the screen is shown. */
export function revealScreen(s, screen) {
  const hit = GROUPS.find(([, items]) => items.some(([sc]) => sc === screen));
  if (hit && s.ui.groups[hit[0]] === false) setGroup(s, hit[0], true);
}
