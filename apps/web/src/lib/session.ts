import {
  ERROR_CODES,
  type ErrorBody,
  type ErrorCode,
  type ErrorDetails,
  type InvitationInfo,
  type Locale,
  type ProfileInput,
  type RegistrationInput,
  type RegistrationRequested,
  type SessionAnswer,
  type SessionDescription,
} from '@sevenbowls/shared';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { computed, ref } from 'vue';

import { rememberFamily } from './last-family';
import { applySessionLocale } from './locale';
import { oneAtATime } from './one-at-a-time';
import { createPasskey, suggestPasskeyName, usePasskey } from './passkeys';

/**
 * The family app's session (Notes/sevenbowls-plan.md §2.5, Slice 8), after the
 * admin area's client: the access token lives in memory only; the refresh
 * token is the httpOnly cookie the browser sends to /api/v1/auth and nowhere
 * else. A 401 is answered with one refresh and one retry. Whoever signs in,
 * the family is remembered on this device, so the next visit without a
 * session finds its login page.
 */

const BASE = '/api/v1';

/** A failed call, with the API's error code for the page to translate. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details: ErrorDetails;

  constructor(status: number, code: ErrorCode, message: string, details: ErrorDetails = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** `unknown` until the first refresh has answered. */
export type SessionState = 'unknown' | 'signedIn' | 'signedOut';

export const sessionState = ref<SessionState>('unknown');

/**
 * Set when a session in use could not be renewed — this device signed out
 * from another one, the member disabled, the session run out (Slice 9a). The
 * router then leads to the sign-in; a deliberate sign-out never sets it.
 */
export const sessionLost = ref(false);
export const session = ref<SessionDescription | null>(null);
let accessToken: string | null = null;
let firstRefresh: Promise<boolean> | null = null;

/** The permissions of the signed-in member; null without a session. */
export const permissions = computed<ReadonlySet<string> | null>(() =>
  session.value ? new Set(session.value.permissions) : null,
);

async function errorFrom(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as ErrorBody;
    return new ApiError(response.status, body.error.code, body.error.message, body.error.details);
  } catch {
    return new ApiError(response.status, ERROR_CODES.INTERNAL, response.statusText);
  }
}

/** Whether an answer is a session; a proxy's page or a stray JSON is not. */
function isSessionAnswer(body: unknown): body is SessionAnswer {
  if (typeof body !== 'object' || body === null) return false;
  const answer = body as Partial<SessionAnswer>;
  return (
    typeof answer.accessToken === 'string' &&
    typeof answer.user === 'object' &&
    answer.user !== null &&
    Array.isArray(answer.permissions)
  );
}

/** Takes over a session the API handed out (sign-in, invitation, refresh). */
function startSession(body: unknown): void {
  if (!isSessionAnswer(body)) throw new ApiError(500, ERROR_CODES.INTERNAL, 'Not a session');
  accessToken = body.accessToken;
  session.value = { user: body.user, family: body.family, permissions: body.permissions };
  sessionState.value = 'signedIn';
  sessionLost.value = false;
  if (body.family) rememberFamily(body.family.slug);
  applySessionLocale(body.user.locale, body.family?.locale ?? null);
}

function forgetSession(): void {
  accessToken = null;
  session.value = null;
  sessionState.value = 'signedOut';
}

/**
 * Trades the refresh cookie for an access token. False when there is no
 * session (no cookie, expired, revoked, offline): the router then leads to
 * the sign-in. Calls that overlap share one refresh.
 */
export const refreshSession = oneAtATime('sevenbowls-session', renewSession);

async function renewSession(): Promise<boolean> {
  try {
    const response = await fetch(`${BASE}/auth/refresh`, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
    });
    if (!response.ok) throw await errorFrom(response);
    startSession(await response.json());
    return true;
  } catch (error) {
    const refused = error instanceof ApiError && error.status === 401;
    // No network or a restart says nothing about the session. The live channel
    // asks unprompted, so it must not sign anyone out in a dead spot.
    if (sessionState.value === 'signedIn' && !refused) return false;
    if (sessionState.value === 'signedIn') sessionLost.value = true;
    forgetSession();
    return false;
  }
}

/**
 * Whether there is a session, asking the API once per page load. Every
 * guard calls it; only the first navigation waits for the network.
 */
export function ensureSession(): Promise<boolean> {
  if (sessionState.value !== 'unknown') return Promise.resolve(sessionState.value === 'signedIn');
  firstRefresh ??= refreshSession();
  return firstRefresh;
}

/**
 * Sends a request with the access token; a 401 is answered with one refresh
 * and one retry. Throws ApiError for what still fails.
 */
async function sendWithSession(path: string, init: RequestInit): Promise<Response> {
  const send = (): Promise<Response> =>
    fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        ...init.headers,
        ...(accessToken !== null ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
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

/** Opens a stream of events (lib/live.ts); anything else, such as a proxy's page, throws. */
export async function openStream(
  path: string,
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const response = await sendWithSession(path, {
    headers: { Accept: 'text/event-stream' },
    cache: 'no-store',
    signal,
  });
  const type = response.headers.get('Content-Type') ?? '';
  if (!type.startsWith('text/event-stream') || response.body === null) {
    throw new Error('Not a stream of events');
  }
  return response.body;
}

/**
 * One call with the session; JSON in, JSON out (`undefined` for a 204). Throws
 * ApiError. `file` sends a file as the raw body instead (Slice 13): the API
 * reads its type from the content, so the browser's guess is passed along
 * only as a hint.
 */
export async function api<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    file?: Blob;
  } = {},
): Promise<T> {
  const { body, file } = options;
  const contentType =
    file !== undefined
      ? file.type || 'application/octet-stream'
      : body !== undefined
        ? 'application/json'
        : null;
  const response = await sendWithSession(path, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      ...(contentType !== null ? { 'Content-Type': contentType } : {}),
    },
    body: file ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/**
 * A call before any session exists (the sign-in steps): no access token, and
 * a 401 is an answer, not a reason to refresh.
 */
async function publicCall<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });
  if (!response.ok) throw await errorFrom(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

interface Ceremony<O> {
  ceremonyId: string;
  options: O;
}

/** Asks for a sign-in code. The answer is the same whether the address belongs to the family or not. */
export async function requestLoginCode(slug: string, email: string): Promise<void> {
  await publicCall<void>('/auth/code/request', { slug, email });
}

/** Signs in with the code from the mail. */
export async function signInWithCode(slug: string, email: string, code: string): Promise<void> {
  startSession(await publicCall<unknown>('/auth/code/verify', { slug, email, code }));
}

/** Signs in with the link from the mail (its token from the fragment). */
export async function signInWithLink(token: string): Promise<void> {
  startSession(await publicCall<unknown>('/auth/code/link', { token }));
}

/**
 * Signs in with a passkey on a family's login page: the browser offers the
 * passkeys it holds for this site; only one of this family's members gets in.
 */
export async function signInWithPasskey(slug: string): Promise<void> {
  const ceremony = await publicCall<Ceremony<PublicKeyCredentialRequestOptionsJSON>>(
    '/auth/passkey/options',
    {},
  );
  const response = await usePasskey(ceremony.options);
  startSession(
    await publicCall<unknown>('/auth/passkey/verify', {
      slug,
      ceremonyId: ceremony.ceremonyId,
      response,
    }),
  );
}

/** What an invitation link is for, before it is accepted. */
export function readInvitation(token: string): Promise<InvitationInfo> {
  return publicCall<InvitationInfo>('/auth/invitation/info', { token });
}

/** Accepts an invitation, which signs in. */
export async function acceptInvitation(token: string): Promise<void> {
  startSession(await publicCall<unknown>('/auth/invitation/accept', { token }));
}

/** Asks to register a family (Slice 10); a code goes to the address. Returns the request's ID. */
export async function requestRegistration(input: RegistrationInput): Promise<string> {
  return (await publicCall<RegistrationRequested>('/registration/request', input)).id;
}

/** Confirms a registration with the code from the mail; the family exists, and its admin is signed in. */
export async function confirmRegistration(id: string, code: string): Promise<void> {
  startSession(await publicCall<unknown>('/registration/verify', { id, code }));
}

/** Confirms a registration with the link from the mail (its token from the fragment). */
export async function confirmRegistrationLink(token: string): Promise<void> {
  startSession(await publicCall<unknown>('/registration/link', { token }));
}

/** Adds a passkey to the signed-in member's account; returns the API's answer (the new list). */
export async function addPasskey<T>(name: string = suggestPasskeyName()): Promise<T> {
  const ceremony = await api<Ceremony<PublicKeyCredentialCreationOptionsJSON>>(
    '/passkeys/options',
    { method: 'POST' },
  );
  const response = await createPasskey(ceremony.options);
  return api<T>('/passkeys', {
    method: 'POST',
    body: { ceremonyId: ceremony.ceremonyId, name, response },
  });
}

/**
 * Changes the member's own name or language (Slice 9); the answer is the
 * session as it is now. A profile language is shown at once.
 */
export async function saveProfile(input: ProfileInput): Promise<void> {
  const answer = await api<SessionDescription>('/me', { method: 'PATCH', body: input });
  session.value = answer;
  applySessionLocale(answer.user.locale, answer.family?.locale ?? null);
}

/**
 * The footer's language switch while signed in: the choice goes to the
 * profile too (decided 2026-12-18), so mails and other devices follow it.
 * Quietly: the switch has already worked on this device, and a failure here
 * (offline, say) is no reason to bother anyone.
 */
export async function saveProfileLocale(locale: Locale): Promise<void> {
  if (sessionState.value !== 'signedIn' || session.value?.user.locale === locale) return;
  try {
    await saveProfile({ locale });
  } catch {
    // The device keeps the choice; the profile catches up with the next one.
  }
}

/** Ends the session: the cookie is revoked on the server, the token forgotten here. */
export async function signOut(): Promise<void> {
  try {
    await fetch(`${BASE}/auth/logout`, { method: 'POST', credentials: 'same-origin' });
  } finally {
    forgetSession();
  }
}

/** Back to "not asked yet"; for the tests, which share this module. */
export function resetSession(): void {
  accessToken = null;
  firstRefresh = null;
  session.value = null;
  sessionState.value = 'unknown';
  sessionLost.value = false;
}
