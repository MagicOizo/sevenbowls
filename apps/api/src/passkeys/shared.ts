import { ERROR_CODES, PASSKEY_NAME_MAX_LENGTH } from '@sevenbowls/shared';
import type { Request } from 'express';
import { z } from 'zod';

import { isUniqueViolation } from '../families/repository.js';
import { ApiError, badRequest, notFound } from '../lib/api-error.js';
import { isEntityId } from '../lib/ids.js';
import { insertPasskey } from './repository.js';
import type { NewCredential } from './webauthn.js';

/**
 * What the passkey routes of both worlds share (admin-routes.ts since
 * Slice 7, family-routes.ts since Slice 8): request shapes, the uniform
 * failure answers, and storing a verified passkey.
 */

/** The constraint that keeps one credential to one account. */
const CREDENTIAL_CONSTRAINT = 'passkeys_credential_id_key';

export const passkeyNameSchema = z.string().trim().min(1).max(PASSKEY_NAME_MAX_LENGTH);

export const signInSchema = z.object({ ceremonyId: z.string().max(100), response: z.unknown() });

export const addSchema = z.object({
  ceremonyId: z.string().max(100),
  name: passkeyNameSchema,
  response: z.unknown(),
});

export const renameSchema = z.object({ name: passkeyNameSchema });

/** Parses a body or answers 400 with the issues. */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw badRequest(parsed.error.issues.map((issue) => issue.message).join('; '));
}

/** The one answer to every failed sign-in: nobody learns which part failed. */
export const signInFailed = (): ApiError =>
  new ApiError(401, ERROR_CODES.PASSKEY_FAILED, 'Signing in with this passkey did not work');

/** A registration that could not be verified (setup or adding a passkey). */
export const registrationFailed = (): ApiError =>
  new ApiError(400, ERROR_CODES.PASSKEY_FAILED, 'The passkey could not be registered');

/** The `:id` of the path when it is a passkey ID; anything else is a 404. */
export function passkeyIdOf(req: Request): string {
  const id = req.params.id;
  if (!isEntityId('passkey', id)) throw notFound();
  return id;
}

/** Stores a passkey; a credential that some account holds already is a failed registration. */
export async function storePasskey(
  db: Parameters<typeof insertPasskey>[0],
  userId: string,
  name: string,
  credential: NewCredential,
): Promise<string> {
  try {
    return await insertPasskey(db, userId, name, credential);
  } catch (error) {
    if (isUniqueViolation(error, CREDENTIAL_CONSTRAINT)) throw registrationFailed();
    throw error;
  }
}
