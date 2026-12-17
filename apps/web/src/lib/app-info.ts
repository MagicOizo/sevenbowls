/** What `GET /api/v1/version` answers. */
export interface AppInfo {
  name: string;
  version: string;
  environment: string;
}

/**
 * Asks the API which version is running. Null when the API cannot be reached
 * or answers with something else, so a page can show it without failing.
 */
export async function fetchAppInfo(): Promise<AppInfo | null> {
  try {
    const response = await fetch('/api/v1/version', { headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    return (await response.json()) as AppInfo;
  } catch {
    return null;
  }
}
