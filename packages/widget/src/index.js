// The widget's server-side surface: everything the server needs for /widget.js and
// /widget/frame. The browser code lives in ./browser and reaches visitors only
// through loadWidgetSource().
export { widgetConfig, configLine, widgetScript, frameDocument, frameQuery, TENANT_RE, CONFIG_FIELDS } from './serve.js';
export { loadWidgetSource, ENTRY_URL } from './source.js';
export { bundleWidget, collectModules, textKeys } from './bundle.js';
