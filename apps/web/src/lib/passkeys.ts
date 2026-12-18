import {
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  WebAuthnError,
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';

/**
 * The browser half of passkeys (Notes/sevenbowls-plan.md §2.5.1, Slice 7),
 * around @simplewebauthn/browser. The admin area uses it now, the family app
 * from Slice 8. The API decides everything; this only asks the browser and
 * sorts what can go wrong into a few cases a page can put in words.
 */

/** What went wrong, as a page says it. */
export type PasskeyProblem =
  /** The browser has no WebAuthn at all (or the page is not a secure context). */
  | 'unsupported'
  /** The person closed the dialog, or it timed out — nothing to report loudly. */
  | 'cancelled'
  /** This authenticator holds a passkey of the account already. */
  | 'exists'
  /** The authenticator cannot keep a passkey or verify its user (old security keys). */
  | 'authenticator'
  /** Anything else. */
  | 'failed';

export class PasskeyError extends Error {
  readonly problem: PasskeyProblem;

  constructor(problem: PasskeyProblem, cause?: unknown) {
    super(`Passkey: ${problem}`, { cause });
    this.name = 'PasskeyError';
    this.problem = problem;
  }
}

/** Whether this browser can use passkeys here; false over plain http to a non-local host. */
export function passkeysSupported(): boolean {
  return browserSupportsWebAuthn();
}

function problemOf(error: unknown): PasskeyProblem {
  if (error instanceof WebAuthnError) {
    switch (error.code) {
      case 'ERROR_CEREMONY_ABORTED':
        return 'cancelled';
      case 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED':
        return 'exists';
      case 'ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT':
      case 'ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT':
      case 'ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCREDPARAMS_ALG':
        return 'authenticator';
      default:
        return 'failed';
    }
  }
  // Closing the dialog and running out of time both arrive as NotAllowedError.
  if (error instanceof Error && error.name === 'NotAllowedError') return 'cancelled';
  return 'failed';
}

/** Asks the browser to create a passkey. Throws PasskeyError. */
export async function createPasskey(
  options: PublicKeyCredentialCreationOptionsJSON,
): Promise<RegistrationResponseJSON> {
  if (!passkeysSupported()) throw new PasskeyError('unsupported');
  try {
    return await startRegistration({ optionsJSON: options });
  } catch (error) {
    throw new PasskeyError(problemOf(error), error);
  }
}

/** Asks the browser to sign in with a passkey of its choice. Throws PasskeyError. */
export async function usePasskey(
  options: PublicKeyCredentialRequestOptionsJSON,
): Promise<AuthenticationResponseJSON> {
  if (!passkeysSupported()) throw new PasskeyError('unsupported');
  try {
    return await startAuthentication({ optionsJSON: options });
  } catch (error) {
    throw new PasskeyError(problemOf(error), error);
  }
}

/** A name to suggest for a new passkey: the browser and system it is made on. */
export function suggestPasskeyName(userAgent: string = navigator.userAgent): string {
  const system = /iPhone|iPad/.test(userAgent)
    ? 'iOS'
    : /Android/.test(userAgent)
      ? 'Android'
      : /Mac OS X/.test(userAgent)
        ? 'macOS'
        : /Windows/.test(userAgent)
          ? 'Windows'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : '';
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Firefox\//.test(userAgent)
      ? 'Firefox'
      : /Chrome\//.test(userAgent)
        ? 'Chrome'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : '';
  return [browser, system].filter(Boolean).join(' · ') || 'Passkey';
}
