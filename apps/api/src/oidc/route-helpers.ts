import type { Request } from 'express';

/** The technical words of a failure for the log, clipped. */
export function detailOf(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    if (current.message !== '') parts.push(current.message);
    current = current.cause;
  }
  const text = parts.join(' — ') || String(error);
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}

/** A query value as one plain string, or null. */
export function queryValue(req: Request, name: string): string | null {
  const value = req.query[name];
  return typeof value === 'string' ? value : null;
}

/**
 * The URL to hand the code exchange: from the redirect URI (so from
 * PUBLIC_URL, or ADMIN_URL for the admin flow), with the query as it came (blueprint, finding 3).
 */
export function callbackUrl(redirectUri: string, req: Request): URL {
  const url = new URL(redirectUri);
  url.search = new URL(req.originalUrl, 'http://callback.invalid').search;
  return url;
}
