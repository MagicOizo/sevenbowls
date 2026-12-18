import type { RegistrationInfo } from '@sevenbowls/shared';

/**
 * Whether the instance offers self-registration (Slice 10): switched on by
 * its admin, with mail and a privacy policy. Anything that goes wrong —
 * offline, an older server — counts as no: the welcome page then simply
 * shows no link.
 */
export async function fetchRegistrationAvailable(): Promise<boolean> {
  try {
    const response = await fetch('/api/v1/registration', {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return false;
    const body = (await response.json()) as Partial<RegistrationInfo>;
    return body.available === true;
  } catch {
    return false;
  }
}
