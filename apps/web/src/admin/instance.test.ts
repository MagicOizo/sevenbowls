import { afterEach, describe, expect, test, vi } from 'vitest';

import { legal, resetLegal } from '../lib/legal';
import {
  adminAppInfo,
  ADMIN_INSTANCE_DATA_ID,
  familyAppUrl,
  loadAdminLegal,
  publicUrl,
  resetAdminInstance,
  setAdminLegal,
} from './instance';

const IMPRINT = {
  imprint: { de: { kind: 'url' as const, url: 'https://example.test/impressum' } },
  privacy: {},
};

function putBlock(text: string): void {
  const block = document.createElement('script');
  block.type = 'application/json';
  block.id = ADMIN_INSTANCE_DATA_ID;
  block.textContent = text;
  document.body.append(block);
}

describe('the admin page’s instance block (package Admin-Host)', () => {
  afterEach(() => {
    document.getElementById(ADMIN_INSTANCE_DATA_ID)?.remove();
    resetAdminInstance();
    resetLegal();
    vi.unstubAllGlobals();
  });

  test('links into the family app start with PUBLIC_URL from the block', () => {
    putBlock(JSON.stringify({ publicUrl: 'https://sevenbowls.example', legal: IMPRINT }));
    expect(publicUrl()).toBe('https://sevenbowls.example');
    expect(familyAppUrl('/impressum')).toBe('https://sevenbowls.example/impressum');
  });

  test('the legal pages come from the block, without asking the family API', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    putBlock(JSON.stringify({ publicUrl: 'https://sevenbowls.example', legal: IMPRINT }));
    loadAdminLegal();
    expect(legal.value).toEqual(IMPRINT);
    expect(fetch).not.toHaveBeenCalled();
    // After saving the settings, the snapshot's answer replaces it.
    setAdminLegal({ imprint: {}, privacy: {} });
    expect(legal.value).toEqual({ imprint: {}, privacy: {} });
  });

  test('without a block (the dev server) the page’s own origin and the family API', () => {
    const fetch = vi.fn(() => Promise.resolve(Response.json(IMPRINT)));
    vi.stubGlobal('fetch', fetch);
    expect(publicUrl()).toBe(window.location.origin);
    loadAdminLegal();
    expect(fetch).toHaveBeenCalledWith('/api/v1/legal', expect.anything());
  });

  test('the version comes from the block, else from /api/v1/version', async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(Response.json({ name: 'Sevenbowls', version: '9', environment: 'dev' })),
    );
    vi.stubGlobal('fetch', fetch);
    const app = { name: 'Sevenbowls', version: '1.2.3', environment: 'production' };
    putBlock(JSON.stringify({ publicUrl: 'https://sevenbowls.example', legal: IMPRINT, app }));
    expect(await adminAppInfo()).toEqual(app);
    expect(fetch).not.toHaveBeenCalled();
    document.getElementById(ADMIN_INSTANCE_DATA_ID)?.remove();
    resetAdminInstance();
    expect((await adminAppInfo())?.version).toBe('9');
    expect(fetch).toHaveBeenCalledWith('/api/v1/version', expect.anything());
  });

  test('a broken block counts as none', () => {
    putBlock('{not json');
    expect(publicUrl()).toBe(window.location.origin);
    resetAdminInstance();
    document.getElementById(ADMIN_INSTANCE_DATA_ID)?.remove();
    putBlock(JSON.stringify({ publicUrl: 42 }));
    expect(publicUrl()).toBe(window.location.origin);
  });
});
