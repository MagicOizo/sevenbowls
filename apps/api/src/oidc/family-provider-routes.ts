import {
  ERROR_CODES,
  FAMILY_OIDC_CALLBACK_PATH,
  type FamilyOidcView,
  OIDC_BUTTON_LABEL_MAX_LENGTH,
  type OidcTestAnswer,
  PERMISSIONS,
  isOidcIssuer,
  oidcRedirectUri,
} from '@sevenbowls/shared';
import type { Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import type { AuthUser } from '../auth/repository.js';
import { withTransaction } from '../db/transaction.js';
import { ApiError } from '../lib/api-error.js';
import { readFamilySettings } from '../members/repository.js';
import { auditFamilyOidcChanged, auditFamilyOidcRemoved, auditOidcTested } from '../lib/audit.js';
import { parseBody } from '../passkeys/shared.js';
import { oidcConfigIncomplete } from '../settings/oidc.js';
import { readSettings } from '../settings/repository.js';
import { testOidcConnection } from './connection-test.js';
import {
  type FamilyProviderWrite,
  deleteFamilyProvider,
  lockFamilyForSignIn,
  missingProviderFields,
  readFamilyProvider,
  readProviderFingerprint,
  recordFamilyProviderTest,
  writeFamilyProvider,
  writeVoidsTest,
} from './family-providers.js';
import type { ProviderCache } from './flow.js';
import { oidcFetchFor } from './providers.js';

/**
 * A family's own sign-in provider (package OIDC, Slice 27), set up by its
 * family admins (`family.settings`; decided 2026-12-21) under
 * `/api/v1/family/oidc`. The family is always the caller's own, from the
 * session. The secret never leaves the server.
 *
 * The family chooses `oidc` only once its provider passed a test
 * (members/routes.ts). While it is on `oidc`, issuer, client ID and secret
 * stay as tested — a test then only reports, a red one does not switch the
 * provider off (settings/oidc.ts) — and the provider cannot be removed: another method first
 * (decided 2026-12-22) — the label may change. The test fetches with the
 * guarded fetch, private networks only by the server admin's setting
 * `oidc.familyPrivateNetworks`; it sits under the import limit (app.ts).
 */

/** Empty means "not entered"; the issuer must be one discovery can use. */
const providerSchema = z
  .object({
    issuer: z
      .string()
      .trim()
      .max(500)
      .refine((value) => value === '' || isOidcIssuer(value)),
    clientId: z.string().trim().max(255),
    clientSecret: z.string().min(1).max(1000).optional(),
    buttonLabel: z.string().trim().max(OIDC_BUTTON_LABEL_MAX_LENGTH),
  })
  .strict();

const blank = (value: string): string | null => (value === '' ? null : value);

function familyIdOf(user: AuthUser): string {
  if (user.family === null) throw new Error('A family session without a family');
  return user.family.id;
}

const inUse = (): ApiError =>
  new ApiError(
    409,
    ERROR_CODES.OIDC_PROVIDER_IN_USE,
    'The family signs in with this provider; choose another method first',
  );

export function addFamilyProviderRoutes(
  router: Router,
  deps: ApiDeps,
  providers: Pick<ProviderCache, 'invalidate'>,
): void {
  const { pool, config } = deps;
  const key = config.configEncryptionKey;
  const guards = [
    createRequireAuth(pool, deps.keys, 'family'),
    createRequirePermission(pool, PERMISSIONS.FAMILY_SETTINGS),
  ];
  const redirectUri = oidcRedirectUri(config.publicUrl, FAMILY_OIDC_CALLBACK_PATH);
  const fetchFor = oidcFetchFor(deps);

  async function view(familyId: string): Promise<FamilyOidcView> {
    const provider = await readFamilyProvider(pool, familyId, key);
    const { signInMethod } = await readFamilySettings(pool, familyId);
    return {
      redirectUri,
      issuer: provider?.issuer ?? null,
      clientId: provider?.clientId ?? null,
      // An unreadable secret counts as none: it has to be entered again.
      secretSet: (provider?.clientSecret ?? null) !== null,
      buttonLabel: provider?.buttonLabel ?? null,
      missing: missingProviderFields(provider),
      lastTest: provider?.lastTest ?? null,
      inUse: signInMethod === 'oidc',
    };
  }

  router.get('/family/oidc', ...guards, async (_req, res) => {
    const answer = await view(familyIdOf(getAuthUser(res)));
    res.set('Cache-Control', 'no-store');
    res.json(answer);
  });

  router.put('/family/oidc', ...guards, async (req, res) => {
    const body = parseBody(providerSchema, req.body);
    const user = getAuthUser(res);
    const familyId = familyIdOf(user);
    const write: FamilyProviderWrite = {
      issuer: blank(body.issuer),
      clientId: blank(body.clientId),
      ...(body.clientSecret !== undefined ? { clientSecret: body.clientSecret } : {}),
      buttonLabel: blank(body.buttonLabel),
    };
    const changed = await withTransaction(pool, async (client) => {
      const method = await lockFamilyForSignIn(client, familyId);
      const before = await readFamilyProvider(client, familyId, key, { lock: true });
      const voidTest = writeVoidsTest(before, write);
      // Only the label of a provider in use: what was tested stays.
      if (method === 'oidc' && voidTest) throw inUse();
      await writeFamilyProvider(client, familyId, write, { key, userId: user.id, voidTest });
      return [
        ...(write.issuer !== (before?.issuer ?? null) ? ['issuer'] : []),
        ...(write.clientId !== (before?.clientId ?? null) ? ['clientId'] : []),
        ...(write.clientSecret !== undefined ? ['clientSecret'] : []),
        ...(write.buttonLabel !== (before?.buttonLabel ?? null) ? ['buttonLabel'] : []),
      ];
    });
    // A corrected provider must count for the next sign-in.
    providers.invalidate();
    if (changed.length > 0) {
      auditFamilyOidcChanged({
        user: user.id,
        family: familyId,
        changed,
        issuer: write.issuer,
        ip: req.ip,
      });
    }
    const answer = await view(familyId);
    res.set('Cache-Control', 'no-store');
    res.json(answer);
  });

  router.delete('/family/oidc', ...guards, async (req, res) => {
    const user = getAuthUser(res);
    const familyId = familyIdOf(user);
    const removed = await withTransaction(pool, async (client) => {
      if ((await lockFamilyForSignIn(client, familyId)) === 'oidc') throw inUse();
      return deleteFamilyProvider(client, familyId);
    });
    providers.invalidate();
    if (removed) auditFamilyOidcRemoved({ user: user.id, family: familyId, ip: req.ip });
    const answer = await view(familyId);
    res.set('Cache-Control', 'no-store');
    res.json(answer);
  });

  /**
   * Tests what is stored (Slice 23's three looks: discovery without cache, an
   * asymmetric algorithm, a signing key). A red result is an answer (200)
   * and is stored; without issuer, client ID or secret a 409, nothing tried.
   * Stored only if the provider is still the one tested.
   */
  router.post('/family/oidc/test', ...guards, async (req, res) => {
    const user = getAuthUser(res);
    const familyId = familyIdOf(user);
    // The fingerprint first: whatever changes after it voids this test.
    const fingerprint = await readProviderFingerprint(pool, familyId);
    const provider = await readFamilyProvider(pool, familyId, key);
    const missing = missingProviderFields(provider);
    if (provider === null || missing.length > 0) {
      throw oidcConfigIncomplete(409, 'family', missing);
    }
    const { issuer, clientId, clientSecret } = provider;
    if (issuer === null || clientId === null || clientSecret === null) {
      throw oidcConfigIncomplete(409, 'family', missing);
    }
    const { settings } = await readSettings(pool, key);
    const status = await testOidcConnection(
      { issuer, clientId, clientSecret },
      {
        fetch: fetchFor(settings['oidc.familyPrivateNetworks'] ? 'family-private' : 'family'),
        ...(deps.oidc?.discovery ? { discovery: deps.oidc.discovery } : {}),
      },
    );
    await withTransaction(pool, async (client) => {
      const now = await readProviderFingerprint(client, familyId, { lock: true });
      if (now !== null && now === fingerprint) {
        await recordFamilyProviderTest(client, familyId, status);
      }
    });
    auditOidcTested({
      user: user.id,
      config: 'own',
      family: familyId,
      issuer,
      error: status.error,
      detail: status.detail,
      ip: req.ip,
    });
    const answer: OidcTestAnswer = { status };
    res.set('Cache-Control', 'no-store');
    res.json(answer);
  });
}
