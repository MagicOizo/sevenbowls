import {
  DEFAULT_LOCALE,
  PERMISSIONS,
  type MailTestAnswer,
  type SettingKey,
  type SettingValue,
  type SettingsSnapshot,
  isLocale,
} from '@sevenbowls/shared';
import type { Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import { badRequest } from '../lib/api-error.js';
import { auditSettingsChanged } from '../lib/audit.js';
import { missingLegalPages, readLegal } from '../legal/routes.js';
import { createMailer, mailConfigProblem, mailStatusFrom } from '../mail/mailer.js';
import { testMail } from '../mail/templates.js';
import { registrationProblems } from '../registration/availability.js';
import { SETTING_KEYS, isReadonlyKey, isSecretKey, validateIncoming } from './registry.js';
import { type StoredSettings, readSettings, writeSettings } from './repository.js';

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
export function addSettingsRoutes(router: Router, deps: ApiDeps): void {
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
    );
  }

  router.get('/settings', ...guards, async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await snapshot());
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
    await writeSettings(pool, updates, config.configEncryptionKey, user.id);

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
}
