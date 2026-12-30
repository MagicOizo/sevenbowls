import {
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { decodeAttestationObject, isoBase64URL } from '@simplewebauthn/server/helpers';
import { z } from 'zod';

import type { WebAuthnConfig } from '../config/env.js';

/**
 * The WebAuthn rules of the instance (Notes/sevenbowls-plan.md §2.5.1, Slice 7),
 * in one place around @simplewebauthn/server, so the admin routes now and the
 * family routes in Slice 8 cannot drift apart:
 *
 *  - **discoverable** passkeys (`residentKey: required`): the sign-in asks for
 *    no address, so it cannot tell anyone which accounts exist;
 *  - **user verification required** (PIN, fingerprint, face): a passkey alone,
 *    taken from an unlocked desk, is not enough;
 *  - **no attestation**: we do not ask which device it is — and accept only
 *    answers without a certificate chain. A chain would make the library
 *    fetch revocation lists from addresses inside a certificate the client
 *    sent, which is a request to wherever a client likes (invariant I-4).
 *  - RP ID and origin from PUBLIC_URL only, never from the request.
 */

const RP_NAME = 'Sevenbowls';

/** What the database keeps of a new passkey. */
export interface NewCredential {
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
}

/** A stored passkey as the verification needs it. */
export interface StoredCredential {
  credentialId: string;
  publicKey: Uint8Array<ArrayBuffer>;
  counter: number;
  transports: string[];
}

const base64url = z
  .string()
  .min(1)
  .max(16_384)
  .regex(/^[A-Za-z0-9_-]+$/);

/** The shape a browser sends back; checked before any of it is decoded. */
const registrationSchema = z.object({
  id: base64url,
  rawId: base64url,
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: base64url,
    attestationObject: base64url,
    transports: z.array(z.string().max(32)).max(10).optional(),
  }),
  clientExtensionResults: z.record(z.string(), z.unknown()),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
});

const authenticationSchema = z.object({
  id: base64url,
  rawId: base64url,
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: base64url,
    authenticatorData: base64url,
    signature: base64url,
    userHandle: base64url.optional(),
  }),
  clientExtensionResults: z.record(z.string(), z.unknown()),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
});

/** Transports a browser may name; anything else is dropped rather than stored. */
const TRANSPORTS = new Set(['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb']);

/** A parsed sign-in answer: the credential it names, and the user handle it carries. */
export interface ParsedAuthentication {
  credentialId: string;
  userHandle: string | undefined;
  response: AuthenticationResponseJSON;
}

/** Why a ceremony failed, for the audit line. */
export type VerificationFailure = 'malformed' | 'attestation' | 'verification_failed' | 'counter';

/** The outcome of a verification. */
export type Verified<T> = { ok: true; value: T } | { ok: false; reason: VerificationFailure };

/**
 * One world's relying party: the RP ID every passkey shares, and the origin
 * its ceremonies run on. An admin passkey answer from the family origin is
 * refused, and the other way round (package Admin-Host).
 */
export interface RelyingParty {
  rpId: string;
  origin: string;
}

/** The admin area's relying party: ADMIN_URL, or PUBLIC_URL without it. */
export function adminParty(config: WebAuthnConfig): RelyingParty {
  return { rpId: config.rpId, origin: config.adminOrigin };
}

/** The families' relying party: always PUBLIC_URL. */
export function familyParty(config: WebAuthnConfig): RelyingParty {
  return { rpId: config.rpId, origin: config.familyOrigin };
}

/** A fresh random user handle: 32 bytes, base64url (43 characters). */
export function newUserHandle(): string {
  return isoBase64URL.fromBuffer(crypto.getRandomValues(new Uint8Array(32)));
}

/** Options to register a passkey for a user; `exclude` keeps one authenticator from registering twice. */
export async function registrationOptions(
  config: RelyingParty,
  user: { handle: string; email: string; displayName: string },
  exclude: ReadonlyArray<{ credentialId: string; transports: string[] }>,
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  return generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: config.rpId,
    userName: user.email,
    userDisplayName: user.displayName,
    userID: isoBase64URL.toBuffer(user.handle),
    attestationType: 'none',
    excludeCredentials: exclude.map((credential) => ({
      id: credential.credentialId,
      transports: credential.transports,
    })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
}

/** Options to sign in: no list of credentials, the authenticator offers its own. */
export async function authenticationOptions(
  config: RelyingParty,
): Promise<PublicKeyCredentialRequestOptionsJSON> {
  return generateAuthenticationOptions({ rpID: config.rpId, userVerification: 'required' });
}

/**
 * Whether the attestation carries no certificate chain: format `none`, or
 * `packed` self-attestation. Anything else is refused before the library sees it.
 */
function withoutCertificates(response: RegistrationResponseJSON): boolean {
  try {
    const decoded = decodeAttestationObject(
      isoBase64URL.toBuffer(response.response.attestationObject),
    );
    const format = decoded.get('fmt');
    if (format !== 'none' && format !== 'packed') return false;
    return decoded.get('attStmt').get('x5c') === undefined;
  } catch {
    return false;
  }
}

/** Checks a registration answer against the challenge; returns the passkey to store. */
export async function verifyRegistration(
  config: RelyingParty,
  body: unknown,
  challenge: string,
): Promise<Verified<NewCredential>> {
  const parsed = registrationSchema.safeParse(body);
  if (!parsed.success) return { ok: false, reason: 'malformed' };
  const response = parsed.data as RegistrationResponseJSON;
  if (!withoutCertificates(response)) return { ok: false, reason: 'attestation' };
  try {
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpId,
      requireUserVerification: true,
    });
    if (!result.verified) return { ok: false, reason: 'verification_failed' };
    const info = result.registrationInfo;
    return {
      ok: true,
      value: {
        credentialId: info.credential.id,
        publicKey: info.credential.publicKey,
        counter: info.credential.counter,
        transports: (response.response.transports ?? []).filter((t) => TRANSPORTS.has(t)),
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
      },
    };
  } catch {
    return { ok: false, reason: 'verification_failed' };
  }
}

/** Reads the credential ID and user handle out of a sign-in answer, or null when malformed. */
export function parseAuthentication(body: unknown): ParsedAuthentication | null {
  const parsed = authenticationSchema.safeParse(body);
  if (!parsed.success) return null;
  return {
    credentialId: parsed.data.id,
    userHandle: parsed.data.response.userHandle,
    response: parsed.data as AuthenticationResponseJSON,
  };
}

/**
 * Checks a sign-in answer against the challenge and the stored key; returns
 * the authenticator's new signature counter. A counter that did not move
 * forward (where the authenticator keeps one) hints at a cloned key.
 */
export async function verifyAuthentication(
  config: RelyingParty,
  answer: ParsedAuthentication,
  challenge: string,
  stored: StoredCredential,
): Promise<Verified<number>> {
  try {
    const result = await verifyAuthenticationResponse({
      response: answer.response,
      expectedChallenge: challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpId,
      credential: {
        id: stored.credentialId,
        publicKey: stored.publicKey,
        counter: stored.counter,
        transports: stored.transports,
      },
      requireUserVerification: true,
    });
    if (!result.verified) return { ok: false, reason: 'verification_failed' };
    return { ok: true, value: result.authenticationInfo.newCounter };
  } catch (error) {
    const counter = error instanceof Error && /counter/i.test(error.message);
    return { ok: false, reason: counter ? 'counter' : 'verification_failed' };
  }
}
