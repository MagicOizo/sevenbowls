import {
  ROLE_PERMISSIONS,
  ROLES,
  type SessionDescription,
  type TermsAnswer,
  type TermsVersion,
} from '@sevenbowls/shared';
import { vi } from 'vitest';

/**
 * A stand-in for the family API in the web tests: answers by path, records
 * every call. Not imported by the app.
 */

/** A signed-in family admin of „Familie mueller“, with every family permission. */
export const TEST_SESSION: SessionDescription = {
  user: {
    id: 'uAAAAAAAAAAA',
    email: 'anna@mueller.test',
    displayName: 'Anna Müller',
    role: ROLES.FAMILY_ADMIN,
    locale: null,
    oidcLinked: false,
  },
  family: {
    id: 'fAAAAAAAAAAA',
    slug: 'mueller',
    name: 'Familie mueller',
    theme: 'paprika',
    locale: 'de',
    localSignIn: true,
  },
  permissions: [...ROLE_PERMISSIONS[ROLES.FAMILY_ADMIN]],
  terms: null,
};

export interface Call {
  method: string;
  path: string;
  body: unknown;
}

type Handler = (call: Call) => Response | undefined;

export interface FamilyApiOptions {
  /** The session behind the refresh cookie; null or omitted for none. */
  session?: SessionDescription | null;
  /** The default family's slug, if the instance has one. */
  defaultFamily?: string;
  /** Slugs of active families (`Familie <slug>`). */
  active?: string[];
  /** Whether the login pages offer a code by mail. */
  mailSignIn?: boolean;
  /** The provider button of the login pages (Slice 26); none when omitted. */
  oidc?: { label: string | null } | null;
  /** Whether code and passkey sign in there (Slice 28); yes when omitted. */
  localSignIn?: boolean;
  /** The theme the login pages name; paprika when omitted. */
  theme?: string;
  /** Whether the instance offers self-registration; no when omitted. */
  registration?: boolean;
  /** The terms of use (Slice 38); none in force when omitted. */
  terms?: TermsAnswer;
  /** Answers the rest; undefined falls through to the defaults below. */
  handler?: Handler;
}

const notFound = (): Response =>
  Response.json({ error: { code: 'not_found', message: 'x' } }, { status: 404 });

/** The answer of a sign-in for this session. */
export function sessionAnswer(session: SessionDescription = TEST_SESSION): Response {
  return Response.json({ accessToken: 'access', expiresIn: 900, ...session });
}

/** A published version of the terms of use for the tests. */
export function termsVersion(
  version: number,
  effectiveAt: string,
  fields: Partial<TermsVersion> = {},
): TermsVersion {
  return {
    version,
    effectiveAt,
    publishedAt: '2026-11-01T10:00:00.000Z',
    texts: { de: `## Fassung ${String(version)}\n\nText der Fassung ${String(version)}.` },
    summaries: {},
    ...fields,
  };
}

/** The answer of `GET /api/v1/terms` for these versions, latest first. */
export function termsAnswer(current: TermsVersion | null, upcoming: TermsVersion | null = null) {
  const versions = [upcoming, current]
    .filter((version): version is TermsVersion => version !== null)
    .map(({ version, effectiveAt }) => ({ version, effectiveAt }));
  return { current, upcoming, versions };
}

/** Stubs `fetch` with the family API; returns the list of calls. */
export function stubFamilyApi(options: FamilyApiOptions = {}): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const call: Call = {
        method: init.method ?? 'GET',
        path: input,
        // JSON parsed; a file (Slice 13) as it was sent.
        body:
          typeof init.body === 'string'
            ? JSON.parse(init.body)
            : init.body instanceof Blob
              ? init.body
              : undefined,
      };
      calls.push(call);
      const handled = options.handler?.(call);
      if (handled) return handled;
      if (input === '/api/v1/auth/refresh') {
        return options.session
          ? sessionAnswer(options.session)
          : Response.json(
              { error: { code: 'invalid_refresh_token', message: 'x' } },
              { status: 401 },
            );
      }
      if (input === '/api/v1/auth/logout') return new Response(null, { status: 204 });
      if (input === '/api/v1/me' && (init.method ?? 'GET') === 'GET' && options.session) {
        return Response.json(options.session);
      }
      if (input === '/api/v1/families/default') {
        return options.defaultFamily
          ? Response.json({ slug: options.defaultFamily, name: `Familie ${options.defaultFamily}` })
          : notFound();
      }
      const bySlug = /^\/api\/v1\/families\/by-slug\/(.+)$/.exec(input);
      if (bySlug) {
        const slug = bySlug[1]!;
        return (options.active ?? []).includes(slug)
          ? Response.json({
              slug,
              name: `Familie ${slug}`,
              theme: options.theme ?? 'paprika',
              mailSignIn: options.mailSignIn ?? true,
              oidc: options.oidc ?? null,
              localSignIn: options.localSignIn ?? true,
            })
          : notFound();
      }
      if (input === '/api/v1/registration') {
        return Response.json({ available: options.registration ?? false });
      }
      if (input === '/api/v1/legal') return Response.json({ imprint: {}, privacy: {} });
      if (input === '/api/v1/terms') {
        return Response.json(options.terms ?? { current: null, upcoming: null, versions: [] });
      }
      if (input === '/api/v1/passkeys') return Response.json({ passkeys: [] });
      if (input === '/api/v1/sessions') {
        return Response.json({
          sessions: [
            {
              id: 'nAAAAAAAAAAA',
              deviceLabel: 'Firefox · Android',
              method: 'code',
              startedAt: '2026-12-01T08:00:00Z',
              lastActiveAt: '2026-12-18T08:00:00Z',
              current: true,
            },
          ],
        });
      }
      return Response.json({ name: 'Sevenbowls', version: '0.1.0-slice.6', environment: 'test' });
    }),
  );
  return calls;
}
