import type { SettingsSnapshot } from '@sevenbowls/shared';
import { vi } from 'vitest';

/**
 * A stand-in for the API in the admin tests: answers by path, records every
 * call. Not imported by the app; the admin build only bundles what main.ts
 * reaches.
 */

export const TEST_ADMIN = {
  id: 'uSSSSSSSSSSS',
  email: 'admin@example.test',
  displayName: 'Admin',
  locale: null,
};

export function snapshot(overrides: Partial<SettingsSnapshot> = {}): SettingsSnapshot {
  return {
    values: {
      'mail.enabled': false,
      'mail.host': null,
      'mail.port': 587,
      'mail.security': 'starttls',
      'mail.user': null,
      'mail.fromAddress': null,
      'mail.fromName': 'Sevenbowls',
      'oidc.adminEnabled': false,
      'oidc.adminIssuer': null,
      'oidc.adminClientId': null,
      'oidc.adminButtonLabel': null,
      'oidc.familyEnabled': false,
      'oidc.familyIssuer': null,
      'oidc.familyClientId': null,
      'oidc.familyButtonLabel': null,
    },
    secrets: {
      'mail.password': 'unset',
      'oidc.adminClientSecret': 'unset',
      'oidc.familyClientSecret': 'unset',
    },
    mailStatus: { at: null, purpose: null, result: null, response: null },
    mailProblem: 'disabled',
    legal: { imprint: {}, privacy: {} },
    oidc: {
      admin: {
        redirectUri: 'https://sevenbowls.example/admin/api/v1/auth/oidc/callback',
        missing: ['issuer', 'clientId', 'clientSecret'],
        lastTest: null,
      },
      family: {
        redirectUri: 'https://sevenbowls.example/api/v1/auth/oidc/callback',
        missing: ['issuer', 'clientId', 'clientSecret'],
        lastTest: null,
      },
    },
    hints: { mailFromDiffersFromUser: false, legalMissing: [], registrationProblems: ['disabled'] },
    ...overrides,
  };
}

export interface Call {
  method: string;
  path: string;
  body: unknown;
}

type Handler = (call: Call) => Response | undefined;

/**
 * Stubs `fetch`. `signedIn` decides the refresh; `handler` answers the rest
 * (undefined → an empty family list, or the version answer).
 */
export function stubApi(options: { signedIn: boolean; handler?: Handler }): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const call: Call = {
        method: init.method ?? 'GET',
        path: input,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      if (input === '/admin/api/v1/auth/refresh') {
        return options.signedIn
          ? Response.json({ accessToken: 'token', user: TEST_ADMIN, family: null, permissions: [] })
          : Response.json(
              { error: { code: 'invalid_refresh_token', message: 'x' } },
              { status: 401 },
            );
      }
      const answer = options.handler?.(call);
      if (answer) return answer;
      // The families page opens first; without a handler it finds none.
      if (input.startsWith('/admin/api/v1/families?') || input === '/admin/api/v1/families') {
        return Response.json({ families: [], next: null, retentionDays: null });
      }
      return Response.json({ name: 'Sevenbowls', version: '1', environment: 'test' });
    }),
  );
  return calls;
}
