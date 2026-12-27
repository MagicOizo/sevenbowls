import {
  DEFAULT_LOCALE,
  ERROR_CODES,
  type FamilyRetentionPreview,
  OIDC_CONFIGS,
  PERMISSIONS,
  type MailTestAnswer,
  type OidcConfigName,
  type OidcTestAnswer,
  type SettingKey,
  type SettingValue,
  type SettingsSnapshot,
  isLocale,
} from '@sevenbowls/shared';
import type { Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import { withTransaction } from '../db/transaction.js';
import { ApiError, badRequest } from '../lib/api-error.js';
import { auditOidcTested, auditSettingsChanged } from '../lib/audit.js';
import { createGuardedFetch } from '../lib/guarded-fetch.js';
import { missingLegalPages, readLegal } from '../legal/routes.js';
import { createMailer, mailConfigProblem, mailStatusFrom } from '../mail/mailer.js';
import { testMail } from '../mail/templates.js';
import { testOidcConnection } from '../oidc/connection-test.js';
import type { ProviderCache } from '../oidc/flow.js';
import { parseBody } from '../passkeys/shared.js';
import { registrationProblems } from '../registration/availability.js';
import { dueFamilies } from '../retention/families.js';
import { retentionPreviewQuery } from '../retention/query.js';
import { SETTING_KEYS, isReadonlyKey, isSecretKey, validateIncoming } from './registry.js';
import {
  assertOidcConfigurations,
  missingOidcFields,
  oidcConfigIncomplete,
  oidcKeys,
  oidcViews,
  recordOidcTestStatus,
  voidedOidcStatus,
} from './oidc.js';
import { type StoredSettings, readRawValues, readSettings, writeSettings } from './repository.js';

/**
 * A write is a partial map of keys to values; the three cases differ on
 * purpose, so a form that sends every field cannot wipe the stored password:
 *  - key absent → unchanged;
 *  - `null` or `''` → cleared (default again; a secret forgotten);
 *  - a value → stored.
 * The registry checks each value; this only fixes the envelope.
 */
const updateSchema = z.object({
  values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});

const testSchema = z.object({ locale: z.string().optional() }).optional();

/** The page's view of the settings: values, secret states, status and hints. */
export function snapshotOf(
  stored: StoredSettings,
  legalMissing: SettingsSnapshot['hints']['legalMissing'],
  publicUrl: string,
): SettingsSnapshot {
  const { settings, secrets } = stored;
  const values: Partial<Record<SettingKey, SettingValue>> = {};
  for (const key of SETTING_KEYS) {
    if (!isSecretKey(key) && !isReadonlyKey(key)) values[key] = settings[key];
  }
  const from = settings['mail.fromAddress'];
  const user = settings['mail.user'];
  return {
    values,
    secrets,
    mailStatus: mailStatusFrom(settings),
    mailProblem: mailConfigProblem(settings),
    oidc: oidcViews(settings, publicUrl),
    hints: {
      mailFromDiffersFromUser:
        from !== null && user !== null && from.toLowerCase() !== user.toLowerCase(),
      legalMissing,
      registrationProblems: registrationProblems(settings, legalMissing),
    },
  };
}

/**
 * The system settings under /admin/api/v1 (Notes/sevenbowls-plan.md §2.5,
 * Slice 5). Every route signs in as admin and checks `admin.settings`
 * (invariant I-5, auth/route-guards.test.ts).
 */
export function addSettingsRoutes(
  router: Router,
  deps: ApiDeps,
  providers?: Pick<ProviderCache, 'invalidate'>,
): void {
  const { pool, config } = deps;
  const guards = [
    createRequireAuth(pool, deps.keys, 'admin'),
    createRequirePermission(pool, PERMISSIONS.ADMIN_SETTINGS),
  ];
  const mailer = createMailer({
    pool,
    config,
    ...(deps.mailTransport ? { createTransport: deps.mailTransport } : {}),
  });

  async function snapshot(): Promise<SettingsSnapshot> {
    return snapshotOf(
      await readSettings(pool, config.configEncryptionKey),
      missingLegalPages(await readLegal(pool)),
      config.publicUrl,
    );
  }

  router.get('/settings', ...guards, async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await snapshot());
  });

  /**
   * The dry run of the retention of deleted families (Slice 30): how many a
   * retention of `?days=` would remove now. Counts, and changes nothing.
   */
  router.get('/settings/retention/preview', ...guards, async (req, res) => {
    const { days } = parseBody(retentionPreviewQuery, req.query);
    const preview: FamilyRetentionPreview = {
      families: (await dueFamilies(pool, days, new Date())).length,
    };
    res.set('Cache-Control', 'no-store');
    res.json(preview);
  });

  router.patch('/settings', ...guards, async (req, res) => {
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) throw badRequest('Expected { values: { key: value } }');

    const updates = new Map<SettingKey, SettingValue>();
    for (const [key, value] of Object.entries(parsed.data.values)) {
      const [validKey, validValue] = validateIncoming(key, value);
      updates.set(validKey, validValue);
    }
    const user = getAuthUser(res);
    await writeSettings(pool, updates, config.configEncryptionKey, user.id, {
      also: voidedOidcStatus,
      check: assertOidcConfigurations,
    });
    // A corrected issuer must count for the next sign-in, not after a restart.
    providers?.invalidate();

    const changed = [...updates.entries()];
    if (changed.length > 0) {
      auditSettingsChanged({
        user: user.id,
        set: changed.filter(([, value]) => value !== null).map(([key]) => key),
        cleared: changed.filter(([, value]) => value === null).map(([key]) => key),
        ip: req.ip,
      });
    }
    res.set('Cache-Control', 'no-store');
    res.json(await snapshot());
  });

  /**
   * A test mail to the signed-in admin's own address. No recipient in the
   * body on purpose (as in eunomia): an instance with someone's SMTP account
   * must not become a way to mail third parties. The language is the page's,
   * so the admin reads the mail in the language they work in.
   */
  router.post('/settings/mail/test', ...guards, async (req, res) => {
    const parsed = testSchema.safeParse(req.body);
    const requested = parsed.success ? parsed.data?.locale : undefined;
    const user = getAuthUser(res);
    const locale = isLocale(requested)
      ? requested
      : isLocale(user.locale)
        ? user.locale
        : DEFAULT_LOCALE;

    const status = await mailer.send({
      to: user.email,
      userId: user.id,
      purpose: 'test',
      locale,
      content: testMail(locale, { name: user.displayName, publicUrl: config.publicUrl }),
    });
    const answer: MailTestAnswer = { recipient: user.email, status };
    res.set('Cache-Control', 'no-store');
    res.json(answer);
  });

  /**
   * Tests the connection to a sign-in provider (Slice 23): against what is
   * stored, also while it is switched off — that is when it is set up. A red
   * result is an answer (200) and is stored; a configuration without issuer,
   * client ID or secret is a 409 and leaves the status alone (nothing was
   * tried). The provider is entered by a server admin, so private networks
   * are open to it (decided 2026-12-21); loopback and link-local are not.
   */
  router.post('/settings/oidc/:config/test', ...guards, async (req, res) => {
    const name = req.params.config as OidcConfigName;
    if (!(OIDC_CONFIGS as readonly string[]).includes(name)) {
      throw new ApiError(404, ERROR_CODES.NOT_FOUND, 'No such sign-in provider');
    }
    const keys = oidcKeys(name);
    const watched = [keys.issuer, keys.clientId, keys.clientSecret];
    const { settings } = await readSettings(pool, config.configEncryptionKey);
    const fingerprint = await readRawValues(pool, watched);
    const issuer = settings[keys.issuer];
    const clientId = settings[keys.clientId];
    const clientSecret = settings[keys.clientSecret];
    if (issuer === null || clientId === null || clientSecret === null) {
      throw oidcConfigIncomplete(409, name, missingOidcFields(settings, name));
    }

    const status = await testOidcConnection(
      { issuer, clientId, clientSecret },
      {
        fetch: deps.oidc?.fetch ?? createGuardedFetch({ allowPrivate: true }),
        ...(deps.oidc?.discovery ? { discovery: deps.oidc.discovery } : {}),
      },
    );
    // Stored only if the provider is still the one tested: an admin who
    // changed it meanwhile must not find the old provider's result.
    await withTransaction(pool, async (client) => {
      await client.query('LOCK TABLE system_settings IN SHARE ROW EXCLUSIVE MODE');
      const now = await readRawValues(client, watched);
      if (now.every((value, index) => value === fingerprint[index])) {
        await recordOidcTestStatus(client, name, status);
      }
    });
    auditOidcTested({
      user: getAuthUser(res).id,
      config: name,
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
