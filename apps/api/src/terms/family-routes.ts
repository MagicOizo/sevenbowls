import {
  ERROR_CODES,
  type FamilyTermsStatus,
  isLocale,
  type Locale,
  PERMISSIONS,
  TERMS_DECISION_CONTEXTS,
  TERMS_DECISIONS,
} from '@sevenbowls/shared';
import type { Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import type { AuthUser } from '../auth/repository.js';
import { withTransaction } from '../db/transaction.js';
import { ApiError } from '../lib/api-error.js';
import { auditTermsDecided } from '../lib/audit.js';
import { createMailer } from '../mail/mailer.js';
import { mailLink, termsObjectionMail } from '../mail/templates.js';
import { parseBody } from '../passkeys/shared.js';
import { listNoticeRecipients } from '../registration/repository.js';
import {
  readFamilyTerms,
  readTermsRefs,
  recordTermsAcceptance,
  recordTermsObjection,
} from './repository.js';

/**
 * The family's answer to the terms of use (Notes/sevenbowls-plan.md, Slice 39):
 *
 *  - `GET  /family/terms` → how the family stands to the version in force and
 *    the announced one (also part of every session answer);
 *  - `POST /family/terms/decision` → a family admin agrees or objects for the
 *    family: ahead in the settings (`context: family`) or at the gate
 *    (`gate`). Only the version in force and the announced one can be
 *    answered. An agreement is final; an objection can be turned into an
 *    agreement. An objection is mailed to the server admins — the family
 *    stays usable, ending the use is the operator's own step.
 *
 * Both stay open at the gate (terms/gate.ts).
 */

const decisionSchema = z.object({
  version: z.number().int().positive(),
  decision: z.enum(TERMS_DECISIONS),
  locale: z.string().refine(isLocale),
  context: z.enum(TERMS_DECISION_CONTEXTS),
});

function familyOf(user: AuthUser): { userId: string; familyId: string } {
  if (user.family === null) throw new Error('A family session without a family');
  return { userId: user.id, familyId: user.family.id };
}

export function addFamilyTermsRoutes(router: Router, deps: ApiDeps): void {
  const { pool, config } = deps;
  const requireAuth = createRequireAuth(pool, deps.keys, 'family');
  const mailer = createMailer({
    pool,
    config,
    ...(deps.mailTransport ? { createTransport: deps.mailTransport } : {}),
  });

  router.get('/family/terms', requireAuth, async (_req, res) => {
    const status: FamilyTermsStatus | null = await readFamilyTerms(
      pool,
      familyOf(getAuthUser(res)),
    );
    res.set('Cache-Control', 'no-store');
    res.json({ terms: status });
  });

  /** The server admins hear of an objection; in the background, the answer does not wait. */
  function noticeObjection(user: AuthUser, version: number): void {
    const family = user.family!;
    void (async () => {
      for (const admin of await listNoticeRecipients(pool)) {
        await mailer
          .send({
            to: admin.email,
            userId: admin.id,
            purpose: 'terms_objection',
            locale: admin.locale,
            content: termsObjectionMail(admin.locale, {
              name: admin.displayName,
              adminName: user.displayName,
              familyName: family.name,
              slug: family.slug,
              version,
              link: mailLink(config.publicUrl, `/admin/families/${family.id}`),
            }),
          })
          // Audited by the mailer; one admin's failure does not keep the others from hearing.
          .catch(() => undefined);
      }
    })().catch((error: unknown) => {
      console.error('The notice of an objection to the terms failed:', error);
    });
  }

  router.post(
    '/family/terms/decision',
    requireAuth,
    createRequirePermission(pool, PERMISSIONS.FAMILY_SETTINGS),
    async (req, res) => {
      const input = parseBody(decisionSchema, req.body);
      const user = getAuthUser(res);
      const member = familyOf(user);
      const locale = input.locale as Locale;
      await withTransaction(pool, async (client) => {
        const { current, upcoming } = await readTermsRefs(client);
        if (input.version !== current?.version && input.version !== upcoming?.version) {
          const latest = upcoming ?? current;
          throw new ApiError(
            409,
            ERROR_CODES.TERMS_CHANGED,
            'Only the version in force and the announced one can be answered',
            latest ? { version: latest.version } : {},
          );
        }
        if (input.decision === 'accepted') {
          await recordTermsAcceptance(client, {
            ...member,
            versions: [input.version],
            locale,
            context: input.context,
          });
        } else if (
          !(await recordTermsObjection(client, {
            ...member,
            version: input.version,
            locale,
            context: input.context,
          }))
        ) {
          throw new ApiError(
            409,
            ERROR_CODES.TERMS_ALREADY_ACCEPTED,
            'The family agreed to this version already',
          );
        }
      });
      auditTermsDecided({
        user: user.id,
        family: member.familyId,
        version: input.version,
        decision: input.decision,
        context: input.context,
        ip: req.ip,
      });
      if (input.decision === 'objected') noticeObjection(user, input.version);
      res.set('Cache-Control', 'no-store');
      res.json({ terms: await readFamilyTerms(pool, member) });
    },
  );
}
