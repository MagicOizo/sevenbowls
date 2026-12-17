import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PRODUCT_NAME } from '@sevenbowls/shared';

import { createApp } from './app.js';

const DEFAULT_PORT = 3000;

/** The port to listen on: PORT if it is a valid port number, 3000 otherwise. */
function readPort(): number {
  const port = Number(process.env.PORT);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT;
}

// The built SPA sits next to the compiled API in the production image
// (/app/apps/web/dist). Absent in dev, where Vite serves it.
const here = dirname(fileURLToPath(import.meta.url));
const webRoot = process.env.WEB_ROOT ?? join(here, '..', '..', 'web', 'dist');

const port = readPort();
const server = createApp({ webRoot }).listen(port, () => {
  console.log(`${PRODUCT_NAME} API listening on port ${port}`);
});

// docker stop sends SIGTERM; close the listener so open requests can finish.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
  });
}
