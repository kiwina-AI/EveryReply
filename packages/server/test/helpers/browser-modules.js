// Lets Node load the console's browser modules as the browser does: an import
// is an address, and the address names the file the server's mounts serve.
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import { MOUNT_DIRS } from '../../ui/serve.js';

const SERVER = new URL('../../', import.meta.url).href;
const MOUNTS = MOUNT_DIRS.map((m) => ({ prefix: m.prefix, url: pathToFileURL(m.dir).href + '/' }));

register('data:text/javascript,' + encodeURIComponent(`
  const SERVER = ${JSON.stringify(SERVER)};
  const MOUNTS = ${JSON.stringify(MOUNTS)};
  export async function resolve(spec, context, next) {
    let address = null;
    if (spec.startsWith('/') && !spec.startsWith('//')) address = spec;
    else if (context.parentURL && /^\\.\\.?\\//.test(spec)) {
      const url = new URL(spec, context.parentURL).href;
      if (url.startsWith(SERVER)) {
        const rel = url.slice(SERVER.length).split('?')[0];
        if (/^(core|vendor)\\//.test(rel)) address = '/' + rel;
      }
    }
    if (address) {
      const m = MOUNTS.find((x) => address.startsWith(x.prefix));
      if (m) return { url: m.url + address.slice(m.prefix.length), shortCircuit: true };
    }
    return next(spec, context);
  }`));
