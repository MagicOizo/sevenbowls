import { createServer, type RequestListener, type Server } from 'node:http';

import { ERROR_CODES, type ErrorBody } from '@sevenbowls/shared';

/** The port is taken: nothing has been changed, so the caller can simply stop. */
export class PortInUseError extends Error {
  constructor(port: number) {
    super(
      `Port ${String(port)} is in use — is another Sevenbowls API running? Nothing was changed.`,
    );
    this.name = 'PortInUseError';
  }
}

/** A listening server that answers 503 until {@link ListeningServer.serve} hands it the app. */
export interface ListeningServer {
  server: Server;
  serve(app: RequestListener): void;
}

const STARTING_BODY: ErrorBody = {
  error: { code: ERROR_CODES.MAINTENANCE, message: 'The API is starting' },
};

/**
 * Takes the port before anything else happens (fixed 2026-12-18). The start
 * gives the app role a new password; a second API started by mistake — a
 * forgotten `dev:up`, a watcher restarting — used to do that and only then
 * fail on the taken port, leaving the running API with a password that no
 * longer worked. Taken first, the port stops the second start before it
 * touches the database.
 *
 * Until the app is ready, every request gets the maintenance answer, which
 * the web app shows as "try again in a moment".
 */
export function listenFirst(port: number, host?: string): Promise<ListeningServer> {
  const starting: RequestListener = (_req, res) => {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '5' });
    res.end(JSON.stringify(STARTING_BODY));
  };
  const server = createServer(starting);
  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      reject(error.code === 'EADDRINUSE' ? new PortInUseError(port) : error);
    });
    server.listen(port, host, () => {
      resolve({
        server,
        serve(app) {
          server.off('request', starting);
          server.on('request', app);
        },
      });
    });
  });
}
