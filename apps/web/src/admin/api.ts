import { ERROR_CODES, type ErrorBody, type ErrorCode, type ErrorDetails } from '@sevenbowls/shared';
import { ref } from 'vue';

/**
 * The admin area's way to the API under /admin/api/v1 (Notes/sevenbowls-plan.md
 * §2.5.1). The access token lives in memory only; the refresh token is the
 * httpOnly cookie the browser sends to /admin/api/v1/auth and nowhere else.
 * A 401 is answered with one refresh and one retry.
 */

const BASE = '/admin/api/v1';

/** A failed call, with the API's error code for the page to translate. */
export class AdminApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details: ErrorDetails;

  constructor(status: number, code: ErrorCode, message: string, details: ErrorDetails = {}) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** The signed-in admin, as `/auth/refresh` describes them. */
export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  locale: string | null;
}

interface SessionAnswer {
  accessToken: string;
  user: AdminUser;
}

/** `loading` until the first refresh has answered. */
export type SessionState = 'loading' | 'signedIn' | 'signedOut';

export const sessionState = ref<SessionState>('loading');
export const currentAdmin = ref<AdminUser | null>(null);
let accessToken: string | null = null;

async function errorFrom(response: Response): Promise<AdminApiError> {
  try {
    const body = (await response.json()) as ErrorBody;
    return new AdminApiError(
      response.status,
      body.error.code,
      body.error.message,
      body.error.details,
    );
  } catch {
    return new AdminApiError(response.status, ERROR_CODES.INTERNAL, response.statusText);
  }
}

/**
 * Trades the refresh cookie for an access token. False when there is no
 * session (no cookie, expired, revoked): the page then says so.
 */
export async function refreshSession(): Promise<boolean> {
  try {
    const response = await fetch(`${BASE}/auth/refresh`, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
    });
    if (!response.ok) throw await errorFrom(response);
    const body = (await response.json()) as SessionAnswer;
    accessToken = body.accessToken;
    currentAdmin.value = body.user;
    sessionState.value = 'signedIn';
    return true;
  } catch {
    accessToken = null;
    currentAdmin.value = null;
    sessionState.value = 'signedOut';
    return false;
  }
}

/** One call; JSON in, JSON out (`undefined` for a 204). Throws AdminApiError. */
export async function adminApi<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'PUT'; body?: unknown } = {},
): Promise<T> {
  const send = (): Promise<Response> =>
    fetch(`${BASE}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken !== null ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: 'same-origin',
    });

  let response = await send();
  if (response.status === 401 && (await refreshSession())) response = await send();
  if (!response.ok) throw await errorFrom(response);
  // A 204 has no body; the caller asked for `T = void` then.
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
