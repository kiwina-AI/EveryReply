// Preview: the Preview shell framed in the console. The frame's
// height comes from CSS (the viewport less the chrome around it), not script.
import { html } from '../lib/lit.js';
import { t } from '../lib/t.js';
import { currentSite } from '../lib/store.js';

export default {
  detail: true,
  plain: false,
  load() {},
  view(s) {
    const site = currentSite(s);
    return html`<iframe id="demo-frame" title=${t('console.preview.frame.title')} src=${'/demo/' + encodeURIComponent(site.id)}></iframe>`;
  },
};
