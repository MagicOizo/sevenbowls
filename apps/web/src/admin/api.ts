import {
  ERROR_CODES,
  type ErrorBody,
  type ErrorCode,
  type ErrorDetails,
  type SetupLinkInfo,
  type SignInOptions,
} from '@sevenbowls/shared';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { ref } from 'vue';

import { oneAtATime } from '../lib/one-at-a-time';
import { createPasskey, usePasskey } from '../lib/passkeys';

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

/** Takes over a session the API handed out (sign-in, setup link, refresh). */
function startSession(body: SessionAnswer): void {
  accessToken = body.accessToken;
  currentAdmin.value = body.user;
  sessionState.value = 'signedIn';
}

/**
 * Trades the refresh cookie for an access token. False when there is no
 * session (no cookie, expired, revoked): the page then says so. Calls that
 * overlap share one refresh.
 */
export const refreshSession = oneAtATime('sevenbowls-admin-session', renewSession);

async function renewSession(): Promise<boolean> {
  try {
    const response = await fetch(`${BASE}/auth/refresh`, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
    });
    if (!response.ok) throw await errorFrom(response);
    startSession((await response.json()) as SessionAnswer);
    return true;
  } catch {
    accessToken = null;
    currentAdmin.value = null;
    sessionState.value = 'signedOut';
    return false;
  }
}

type CallOptions = { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown };

/** One call; JSON in, JSON out (`undefined` for a 204). Throws AdminApiError. */
export async function adminApi<T>(path: string, options: CallOptions = {}): Promise<T> {
  const response = await adminFetch(path, options, 'application/json');
  // A 204 has no body; the caller asked for `T = void` then.
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** One call that answers with a file, e.g. a PDF (Slice 38). Throws AdminApiError. */
export async function adminFile(path: string, options: CallOptions = {}): Promise<Blob> {
  return (await adminFetch(path, options, '*/*')).blob();
}

/** The request with the access token, renewed once on a 401; a failure throws. */
async function adminFetch(path: string, options: CallOptions, accept: string): Promise<Response> {
  const send = (): Promise<Response> =>
    fetch(`${BASE}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        Accept: accept,
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken !== null ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: 'same-origin',
    });

  const used = accessToken;
  let response = await send();
  if (response.status === 401) {
    // Another call may have renewed the session while this one was on its way.
    const renewed = accessToken !== null && accessToken !== used;
    if (renewed || (await refreshSession())) response = await send();
  }
  if (!response.ok) throw await errorFrom(response);
  return response;
}

/**
 * A call before any session exists (the passkey ceremonies): no access
 * token, and a 401 is an answer, not a reason to refresh.
 */
async function publicCall<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as T;
}

interface Ceremony<O> {
  ceremonyId: string;
  options: O;
}

/**
 * Signs in with a passkey (Slice 7): the browser offers the passkeys it holds
 * for this site; no address is asked. Throws PasskeyError when the browser
 * part fails, AdminApiError when the API refuses.
 */
export async function signInWithPasskey(): Promise<void> {
  const ceremony = await publicCall<Ceremony<PublicKeyCredentialRequestOptionsJSON>>(
    '/auth/passkey/options',
    {},
  );
  const response = await usePasskey(ceremony.options);
  startSession(
    await publicCall<SessionAnswer>('/auth/passkey/verify', {
      ceremonyId: ceremony.ceremonyId,
      response,
    }),
  );
}

/** Whether the sign-in page offers the provider's button (Slice 24); null when it cannot tell. */
export async function readSignInOptions(): Promise<SignInOptions | null> {
  try {
    const response = await fetch(`${BASE}/auth/options`, {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
    });
    return response.ok ? ((await response.json()) as SignInOptions) : null;
  } catch {
    return null;
  }
}

/**
 * Where the provider's button leads: a navigation, not a fetch — the browser
 * goes to the provider and comes back to the admin page, signed in or with
 * `?oidc_error=`.
 */
export const OIDC_START_URL = `${BASE}/auth/oidc/start`;

/** What a setup link is for, before anything happens. */
export function readSetupLink(token: string): Promise<SetupLinkInfo> {
  return publicCall<SetupLinkInfo>('/auth/setup/info', { token });
}

/** Redeems a setup link with a new passkey, and signs in with it. */
export async function redeemSetupLink(token: string, name: string): Promise<void> {
  const ceremony = await publicCall<Ceremony<PublicKeyCredentialCreationOptionsJSON>>(
    '/auth/setup/options',
    { token },
  );
  const response = await createPasskey(ceremony.options);
  startSession(
    await publicCall<SessionAnswer>('/auth/setup/verify', {
      token,
      ceremonyId: ceremony.ceremonyId,
      name,
      response,
    }),
  );
}

/** Adds a passkey to the signed-in admin's account; returns the API's answer (the new list). */
export async function addPasskey<T>(name: string): Promise<T> {
  const ceremony = await adminApi<Ceremony<PublicKeyCredentialCreationOptionsJSON>>(
    '/passkeys/options',
    { method: 'POST' },
  );
  const response = await createPasskey(ceremony.options);
  return adminApi<T>('/passkeys', {
    method: 'POST',
    body: { ceremonyId: ceremony.ceremonyId, name, response },
  });
}

/** Ends the session: the cookie is revoked on the server, the token forgotten here. */
export async function signOut(): Promise<void> {
  try {
    await fetch(`${BASE}/auth/logout`, { method: 'POST', credentials: 'same-origin' });
  } finally {
    accessToken = null;
    currentAdmin.value = null;
    sessionState.value = 'signedOut';
  }
}
