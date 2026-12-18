import type { LegalPage, RegistrationProblem } from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { missingLegalPages, readLegal } from '../legal/routes.js';
import { mailConfigProblem } from '../mail/mailer.js';
import type { ResolvedSettings } from '../settings/registry.js';
import { readSettings } from '../settings/repository.js';

/**
 * When the instance takes self-registrations (Slice 10, decided 2026-12-18):
 * the admin switched it on, mail works — the code travels by mail — and a
 * privacy policy exists, which the form points to before it is sent
 * (§2.5.2). One language of the policy is enough; the other falls back to it.
 */
export function registrationProblems(
  settings: ResolvedSettings,
  legalMissing: readonly LegalPage[],
): RegistrationProblem[] {
  const problems: RegistrationProblem[] = [];
  if (!settings['registration.enabled']) problems.push('disabled');
  if (mailConfigProblem(settings) !== null) problems.push('mail');
  if (legalMissing.includes('privacy')) problems.push('privacy');
  return problems;
}

/** The settings registration works with, and whether it is offered now. */
export interface RegistrationState {
  available: boolean;
  dailyLimit: number;
}

/** Reads what decides whether a registration is taken now. */
export async function readRegistrationState(
  db: Queryable,
  encryptionKey: Buffer,
): Promise<RegistrationState> {
  const { settings } = await readSettings(db, encryptionKey);
  const legalMissing = missingLegalPages(await readLegal(db));
  return {
    available: registrationProblems(settings, legalMissing).length === 0,
    dailyLimit: settings['registration.dailyLimit'],
  };
}
