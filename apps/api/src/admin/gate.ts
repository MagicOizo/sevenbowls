import type { RequestHandler } from 'express';

import type { AdminConfig } from '../config/env.js';
import { auditAdminAccessBlocked } from '../lib/audit.js';
import { sendNotFound } from '../lib/error-handler.js';

/**
 * The Content-Security-Policy of the admin area: stricter than the family
 * app's (app.ts). No inline styles, no base URI; nothing here is ever framed.
 */
export const ADMIN_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * The app's own protection of /admin/, for when the reverse proxy is missing
 * or wrong (Notes/sevenbowls-plan.md §2.5.1). Mounted on /admin before
 * anything else there:
 *  - `ADMIN_ENABLED=false`: every path answers 404;
 *  - an address outside `ADMIN_ALLOWED_NETWORKS`: 404 as well, and an audit
 *    line. 404, not 403: the answer is the one an unknown path gets, so a
 *    blocked visitor does not learn that there is anything to block.
 *
 * The client address is `req.ip`, so this is only as reliable as `trust proxy`
 * (TRUST_PROXY): trust a network beyond your own proxies, and a client can
 * choose its address through X-Forwarded-For. README, "Admin area", says so.
 */
export function createAdminGate(config: AdminConfig): RequestHandler {
  return (req, res, next) => {
    if (!config.enabled) {
      sendNotFound(req, res);
      return;
    }
    if (config.allowedNetworks && !config.allowedNetworks.contains(req.ip)) {
      auditAdminAccessBlocked({
        method: req.method,
        path: req.originalUrl.split('?')[0] ?? '',
        ip: req.ip,
      });
      sendNotFound(req, res);
      return;
    }
    res.set('Content-Security-Policy', ADMIN_CSP);
    res.set('X-Robots-Tag', 'noindex, nofollow');
    next();
  };
}
