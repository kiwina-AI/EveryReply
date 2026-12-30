// The console document at / and the files it loads (scripts, styles, icons,
// strings). The document renders its own sign-in view for anonymous callers.
import { createReadStream } from 'node:fs';
import { consoleDocument, consoleStatic } from '../../ui/serve.js';
import { requestProtocol } from '../http/client.js';
import { t } from '../../../core/src/strings.js';

function sendStatic(req, reply) {
  const hit = consoleStatic(req.erPath);
  if (!hit) return reply.code(404).send({ error: t('api.error.generic.not-found') });
  reply.header('Content-Type', hit.type);
  // A build's own addresses never change content; the unversioned ones always revalidate.
  reply.header('Cache-Control', hit.versioned ? 'public, max-age=31536000, immutable' : 'no-cache');
  return reply.send(createReadStream(hit.file));
}

export function routes() {
  return [
    {
      method: 'GET', url: '/', access: 'console',
      handler: async (req, reply) => {
        const doc = consoleDocument({ https: requestProtocol(req) === 'https' });
        for (const [k, v] of Object.entries(doc.headers)) reply.header(k, v);
        return reply.send(doc.body);
      },
    },
    ...['/ui/*', '/core/*', '/vendor/*', '/v/*'].map((url) => ({ method: 'GET', url, access: 'public', handler: sendStatic })),
  ];
}
