import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { sessionAnswer } from '../test/family-api';
import { api, ensureSession, resetSession, sessionLost, sessionState } from './session';

/** An API whose access tokens run out when the test says so. */
let refreshes: number;
let valid: string;
let refresh: () => Promise<Response>;

beforeEach(() => {
  resetSession();
  refreshes = 0;
  refresh = async () => {
    valid = `token-${String(refreshes)}`;
    return Response.json({ ...(await sessionAnswer().json()), accessToken: valid });
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: RequestInit = {}) => {
      if (path.endsWith('/auth/refresh')) {
        refreshes += 1;
        return refresh();
      }
      const { Authorization } = init.headers as Record<string, string>;
      return Authorization === `Bearer ${valid}`
        ? Response.json({ path })
        : Response.json({ error: { code: 'unauthenticated', message: 'x' } }, { status: 401 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

test('calls refused together renew the session once', async () => {
  // The refresh token works once: a second use ends every session of the member.
  await ensureSession();
  expect(refreshes).toBe(1);
  valid = 'run out';
  const answers = await Promise.all([api('/a'), api('/b'), api('/c')]);
  expect(answers).toHaveLength(3);
  expect(refreshes).toBe(2);
  valid = 'run out again';
  await api('/d');
  expect(refreshes).toBe(3);
});

test('tabs take turns where the browser can', async () => {
  const request = vi.fn((_name: string, work: () => Promise<unknown>) => work());
  vi.stubGlobal('navigator', { ...navigator, language: 'de', locks: { request } });
  await ensureSession();
  expect(request).toHaveBeenCalledTimes(1);
});

test('only a refusal ends the session, a dead spot does not', async () => {
  await ensureSession();
  valid = 'run out';
  refresh = () => Promise.reject(new TypeError('Failed to fetch'));
  await expect(api('/a')).rejects.toMatchObject({ status: 401 });
  expect([sessionState.value, sessionLost.value]).toEqual(['signedIn', false]);
  refresh = async () =>
    Response.json({ error: { code: 'invalid_refresh_token', message: 'x' } }, { status: 401 });
  await expect(api('/a')).rejects.toMatchObject({ status: 401 });
  expect([sessionState.value, sessionLost.value]).toEqual(['signedOut', true]);
});
