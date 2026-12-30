// Every console screen, by routing name. Each module exports a default
// { load(s), view(s), detail?, plain?, desc?(s), headExtra?(s), dialogs?(s) }.
import site from './overview.js';
import settings from './settings.js';
import install from './install.js';
import demo from './demo.js';
import appearance from './appearance.js';
import hours from './hours.js';
import pages from './pages.js';
import knowledge from './knowledge.js';
import answers from './answers.js';
import chats from './chats.js';
import provider from './provider.js';
import limits from './limits.js';
import security from './security.js';
import keys from './keys.js';
import password from './account.js';
import system from './system.js';

export const SCREEN_MODULES = { site, settings, install, demo, appearance, hours, pages, knowledge, answers, chats,
  provider, limits, security, keys, password, system };
