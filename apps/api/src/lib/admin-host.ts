import type { Request, RequestHandler } from 'express';

import { sendNotFound } from './error-handler.js';

/**
 * The host a request names, from the raw `Host` header: lower case, without a
 * port or a trailing dot; `''` without the header. Never `req.hostname`:
 * behind a trusted proxy Express reads X-Forwarded-Host there, which a client
 * can send itself when the proxy passes it on.
 */
export function hostOf(req: Request): string {
  const header = req.headers.host ?? '';
  // `[::1]:3000` keeps its brackets; `example:3000` loses the port.
  const host = header.startsWith('[')
    ? header.slice(0, header.indexOf(']') + 1)
    : header.split(':')[0];
  return (host ?? '').toLowerCase().replace(/\.$/, '');
}

/** `/admin` itself or anything below `/admin/`, in exactly this spelling. */
function isAdminPath(path: string): boolean {
  return path === '/admin' || path.startsWith('/admin/');
}

/**
 * With ADMIN_URL (package Admin-Host, 0.10.0) the host decides about the admin
 * area, and only about it (decided 2026-12-30):
 *  - on the admin host only `/admin…` is served; `/` redirects to `/admin/`,
 *    anything else answers 404;
 *  - on every other host — PUBLIC_URL, `localhost` of the health check, an
 *    address in a home lab — `/admin…` answers 404 like an unknown path, with
 *    no redirect and no audit line, so the public host does not tell the
 *    admin host's name.
 * Mounted before the admin gate, which then applies on the admin host as before.
 */
export function createAdminHostGate(adminHost: string): RequestHandler {
  return (req, res, next) => {
    const onAdminHost = hostOf(req) === adminHost;
    if (onAdminHost) {
      if (isAdminPath(req.path)) next();
      else if (req.path === '/' && (req.method === 'GET' || req.method === 'HEAD'))
        res.redirect(308, '/admin/');
      else sendNotFound(req, res);
      return;
    }
    if (isAdminPath(req.path)) sendNotFound(req, res);
    else next();
  };
}
