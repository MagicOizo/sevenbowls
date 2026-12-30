import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isAdminPermission } from '@sevenbowls/shared';

import { API_MOUNTS } from '../app.js';
import { testConfig, UNREACHABLE_POOL } from '../test/fixtures.js';
import { discoverApiRoutes } from '../test/route-table.js';
import { passesTermsGate } from '../terms/gate.js';
import type { GuardInfo } from './middleware.js';
import { createSigningKeys } from './tokens.js';

/**
 * Invariant I-5 as a check (Notes/sevenbowls-plan.md §2.5.1, §2.12): every
 * route that checks a server-admin permission lies under /admin/, and no route
 * under /admin/ does without one — except the few listed here with their
 * reason. The family API, the other way round, has no admin guard at all.
 *
 * A new route fails this file until it is guarded or written down below. The
 * lists are meant to be read: they are the complete set of doors without a
 * permission check.
 */

/** Admin routes without an admin permission, each with why. */
const ADMIN_WITHOUT_PERMISSION: Record<string, string> = {
  'POST /admin/api/v1/auth/refresh':
    'authenticated by the admin refresh cookie; there is no access token yet',
  'POST /admin/api/v1/auth/logout':
    'must work with an expired access token; only revokes the presented cookie',
  'POST /admin/api/v1/auth/setup/info':
    'the setup page names the admin of a setup link before any session exists; needs the token',
  'POST /admin/api/v1/auth/setup/options':
    'starts registering the first (or recovery) passkey; needs a valid setup-link token',
  'POST /admin/api/v1/auth/setup/verify':
    'redeems a setup link with a verified passkey; this is what creates the session',
  'POST /admin/api/v1/auth/passkey/options':
    'starts a sign-in: a challenge, no account named (discoverable passkeys)',
  'POST /admin/api/v1/auth/passkey/verify':
    'the sign-in itself, authenticated by the passkey signature; only active server admins pass',
  'GET /admin/api/v1/auth/options':
    'the sign-in page asks whether there is a provider button and its label; nothing about the provider (Slice 24)',
  'GET /admin/api/v1/auth/oidc/start':
    'sends the browser to the admin provider with state, nonce and PKCE in a signed cookie (Slice 24)',
  'GET /admin/api/v1/auth/oidc/callback':
    'the way back from the provider, authenticated by the flow cookie and the code exchange; only active, linked or verified-address server admins pass (Slice 24)',
};

/** Family routes reachable without signing in, each with why. */
const FAMILY_ANONYMOUS: Record<string, string> = {
  'GET /api/v1/files/:familyId/:fileId/:variant':
    'pictures and recipe files load in <img> and a new tab, which send no access token; the signed address (exp + HMAC, handed out only with a dish) is the permission (Slice 13)',
  'GET /api/v1/family/export/download':
    "the browser saves the family's export itself and sends no access token; the signed link (one minute, HMAC over user and family) names the user, and the route asks again whether they still hold family.settings (Slice 31)",
  'GET /api/v1/legal':
    'imprint and privacy policy must be reachable without sign-in (plan §2.5.2); reads only those rows',
  'GET /api/v1/terms':
    'the terms of use must be readable before registering or accepting an invitation (Slice 38); published versions only',
  'GET /api/v1/terms/:version':
    'an earlier version of the terms of use, readable by anyone like the current one; published versions only',
  'GET /api/v1/terms/:version/pdf':
    'the PDF of a published version, opened in a new tab without an access token; the same text as the page',
  'GET /api/v1/families/default':
    'the home-lab default behind `/` is needed before sign-in (plan §1.2); slug and name of an active family only',
  'GET /api/v1/families/by-slug/:slug':
    'the login page /f/<slug>/login names its family before sign-in; slug and name of an active family only',
  'POST /api/v1/auth/refresh': 'authenticated by the refresh cookie; there is no access token yet',
  'POST /api/v1/auth/logout':
    'must work with an expired access token; only revokes the presented cookie',
  'POST /api/v1/auth/code/request':
    'asks for a sign-in code by mail; answers the same for every address, the mail goes only to a member',
  'POST /api/v1/auth/code/verify':
    'the sign-in by code itself; five tries per code, codes throttled per address',
  'POST /api/v1/auth/code/link':
    'the sign-in by the link of the same mail; authenticated by its one-time token',
  'POST /api/v1/auth/invitation/info':
    'the invitation page names family and person before any session exists; needs the token',
  'POST /api/v1/auth/invitation/accept':
    'accepting an invitation is what creates the account and its first session; needs the token',
  'POST /api/v1/auth/oidc/start':
    "starts a sign-in through the family's provider (slug or invitation token); answers with the provider's address, flow state in a signed cookie (Slice 26)",
  'GET /api/v1/auth/oidc/callback':
    'the way back from the provider, authenticated by the flow cookie and the code exchange; only active members linked, with a verified address, or through their invitation pass (Slice 26)',
  'POST /api/v1/auth/passkey/options':
    'starts a sign-in: a challenge, no account named (discoverable passkeys)',
  'POST /api/v1/auth/passkey/verify':
    "the sign-in itself, authenticated by the passkey signature; only active members of the page's family pass",
  'GET /api/v1/registration':
    'the welcome page asks whether self-registration is offered (plan §2.5); one boolean, no settings',
  'POST /api/v1/registration/request':
    'asks to register a family: only when the admin allows it; throttled per address, per IP and per day',
  'POST /api/v1/registration/verify':
    'confirms a registration by its code; five tries per code; this is what creates family and account',
  'POST /api/v1/registration/link':
    'confirms a registration by the link of the same mail; authenticated by its one-time token',
};

const routes = discoverApiRoutes({
  pool: UNREACHABLE_POOL,
  config: testConfig(),
  keys: createSigningKeys(),
});

const isAuth = (guard: GuardInfo, audience: 'family' | 'admin') =>
  guard.kind === 'auth' && guard.audience === audience;
const isAdminGuard = (guard: GuardInfo) =>
  guard.kind === 'permission' && isAdminPermission(guard.permission);

test('the walk finds the routes of both worlds', () => {
  for (const mount of API_MOUNTS) {
    assert.ok(
      routes.some((route) => route.path.startsWith(`${mount.path}/`)),
      `nothing found under ${mount.path}`,
    );
  }
});

test('the admin router lives under /admin/ and the family router does not', () => {
  for (const mount of API_MOUNTS) {
    assert.equal(mount.path.startsWith('/admin/'), mount.audience === 'admin', mount.path);
  }
});

test('every admin route signs in as admin and checks an admin permission', () => {
  for (const route of routes.filter((r) => r.audience === 'admin')) {
    if (Object.hasOwn(ADMIN_WITHOUT_PERMISSION, route.signature)) {
      assert.deepEqual(
        route.guards,
        [],
        `${route.signature} is listed as unguarded but has guards`,
      );
      continue;
    }
    assert.ok(
      route.guards.some((guard) => isAuth(guard, 'admin')),
      `${route.signature} has no admin sign-in check`,
    );
    assert.ok(route.guards.some(isAdminGuard), `${route.signature} checks no admin permission`);
    assert.ok(
      !route.guards.some((guard) => isAuth(guard, 'family')),
      `${route.signature} accepts a family token`,
    );
  }
});

test('no family route checks an admin permission or takes an admin token', () => {
  for (const route of routes.filter((r) => r.audience === 'family')) {
    assert.ok(!route.path.startsWith('/admin'), route.signature);
    assert.ok(!route.guards.some(isAdminGuard), `${route.signature} checks an admin permission`);
    assert.ok(
      !route.guards.some((guard) => isAuth(guard, 'admin')),
      `${route.signature} accepts an admin token`,
    );
    if (Object.hasOwn(FAMILY_ANONYMOUS, route.signature)) continue;
    assert.ok(
      route.guards.some((guard) => isAuth(guard, 'family')),
      `${route.signature} has no sign-in check and is not listed as anonymous`,
    );
  }
});

test('the exception lists name only routes that exist', () => {
  const signatures = new Set(routes.map((route) => route.signature));
  for (const signature of [
    ...Object.keys(ADMIN_WITHOUT_PERMISSION),
    ...Object.keys(FAMILY_ANONYMOUS),
  ]) {
    assert.ok(signatures.has(signature), `${signature} is listed but not served`);
  }
});

/**
 * The family routes a family admin still reaches while their family has not
 * answered new terms of use (terms/gate.ts, Slice 39), written out: a route
 * that slips under an open prefix shows up here.
 */
const OPEN_AT_THE_TERMS_GATE = [
  'DELETE /api/v1/me/oidc',
  'DELETE /api/v1/passkeys/:id',
  'DELETE /api/v1/sessions/:id',
  'GET /api/v1/family/terms',
  'GET /api/v1/me',
  'GET /api/v1/passkeys',
  'GET /api/v1/sessions',
  'PATCH /api/v1/me',
  'PATCH /api/v1/passkeys/:id',
  'POST /api/v1/family/export',
  'POST /api/v1/family/terms/decision',
  'POST /api/v1/passkeys',
  'POST /api/v1/passkeys/options',
  'POST /api/v1/sessions/revoke-others',
];

test('the terms gate leaves open only the routes to answer, to look after oneself and to leave', () => {
  const open = routes
    .filter(
      (route) =>
        route.audience === 'family' &&
        route.guards.some((guard) => isAuth(guard, 'family')) &&
        passesTermsGate(route.path.slice('/api/v1'.length)),
    )
    .map((route) => route.signature)
    .sort();
  assert.deepEqual(open, OPEN_AT_THE_TERMS_GATE);
});
