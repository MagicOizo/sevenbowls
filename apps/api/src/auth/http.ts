import type { CookieOptions, Request, Response } from 'express';

import type { Audience } from './tokens.js';

/**
 * The refresh token lives in an httpOnly cookie bound to the auth path of its
 * world, so JavaScript never sees it and the browser sends it only to refresh
 * and logout — and never a family cookie to /admin/ or the other way round
 * (Notes/sevenbowls-plan.md §2.5.1).
 */
export const REFRESH_COOKIE: Readonly<Record<Audience, { name: string; path: string }>> = {
  family: { name: 'sb_refresh', path: '/api/v1/auth' },
  admin: { name: 'sb_admin_refresh', path: '/admin/api/v1/auth' },
};

function cookieOptions(audience: Audience, secure: boolean, expires?: Date): CookieOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: REFRESH_COOKIE[audience].path,
    // The admin session ends with the browser: no "stay signed in" (§2.5.1).
    ...(expires && audience === 'family' ? { expires } : {}),
  };
}

/** Sets the refresh cookie of a world. */
export function setRefreshCookie(
  res: Response,
  audience: Audience,
  token: string,
  expiresAt: Date,
  secure: boolean,
): void {
  res.cookie(REFRESH_COOKIE[audience].name, token, cookieOptions(audience, secure, expiresAt));
}

/** Clears it, with the same attributes, so browsers actually drop it. */
export function clearRefreshCookie(res: Response, audience: Audience, secure: boolean): void {
  res.clearCookie(REFRESH_COOKIE[audience].name, cookieOptions(audience, secure));
}

/** Parses the `Cookie` header into name → value (no dependency needed). */
export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      // A malformed value is a cookie we did not set; ignore it.
    }
  }
  return cookies;
}

/** The refresh token of a world from the request, if any. */
export function readRefreshCookie(req: Request, audience: Audience): string | undefined {
  return parseCookies(req.headers.cookie)[REFRESH_COOKIE[audience].name];
}
