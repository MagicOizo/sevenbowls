import { WebAuthnError } from '@simplewebauthn/browser';
import { describe, expect, test, vi } from 'vitest';

const browser = vi.hoisted(() => ({ supported: true, startRegistration: vi.fn() }));

vi.mock('@simplewebauthn/browser', async (original) => ({
  ...(await original<typeof import('@simplewebauthn/browser')>()),
  browserSupportsWebAuthn: () => browser.supported,
  startRegistration: browser.startRegistration,
}));

const { PasskeyError, createPasskey, suggestPasskeyName } = await import('./passkeys');

async function problemFor(error: unknown): Promise<string> {
  browser.startRegistration.mockRejectedValueOnce(error);
  try {
    await createPasskey({} as never);
  } catch (caught) {
    return caught instanceof PasskeyError ? caught.problem : 'not a PasskeyError';
  }
  return 'no error';
}

describe('passkeys in the browser', () => {
  test('what can go wrong is sorted into a few cases', async () => {
    const webAuthn = (code: ConstructorParameters<typeof WebAuthnError>[0]['code']) =>
      new WebAuthnError({ message: 'x', code, cause: new Error('x') });
    expect(await problemFor(Object.assign(new Error('x'), { name: 'NotAllowedError' }))).toBe(
      'cancelled',
    );
    expect(await problemFor(webAuthn('ERROR_CEREMONY_ABORTED'))).toBe('cancelled');
    expect(await problemFor(webAuthn('ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED'))).toBe('exists');
    expect(
      await problemFor(webAuthn('ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT')),
    ).toBe('authenticator');
    expect(await problemFor(new Error('odd'))).toBe('failed');

    browser.supported = false;
    expect(await problemFor(new Error('never called'))).toBe('unsupported');
    browser.supported = true;
  });

  test('a new passkey is named after the browser and system it is made on', () => {
    expect(
      suggestPasskeyName(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
      ),
    ).toBe('Safari · macOS');
    expect(
      suggestPasskeyName(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0',
      ),
    ).toBe('Edge · Windows');
    expect(
      suggestPasskeyName('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'),
    ).toBe('Firefox · Linux');
    expect(suggestPasskeyName('curl/8')).toBe('Passkey');
  });
});
