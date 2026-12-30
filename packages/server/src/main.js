// Process entry: the only reader of process.env. Hands the environment to the
// server and stops cleanly on SIGTERM and SIGINT.
import { startServer } from './server.js';

const server = await startServer(process.env);
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, () => { server.close(sig).then(() => process.exit(0), () => process.exit(1)); });
}
