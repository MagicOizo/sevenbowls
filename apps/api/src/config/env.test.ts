import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DEFAULT_MAINTENANCE_FILE, loadConfig, loadDatabaseConfig } from './env.js';

const BASE = {
  DB_HOST: 'db',
  DB_USER: 'sevenbowls',
  DB_PASSWORD: 'secret',
  DB_NAME: 'sevenbowls',
};

describe('loadConfig', () => {
  test('fills in the defaults', () => {
    const config = loadConfig(BASE);

    assert.equal(config.port, 3000);
    assert.equal(config.database.port, 5432);
    assert.equal(config.database.appUser, 'sevenbowls_app');
    assert.equal(config.maintenanceFile, DEFAULT_MAINTENANCE_FILE);
  });

  test('the app role follows the database name, so dev and test get one each', () => {
    assert.equal(
      loadDatabaseConfig({ ...BASE, DB_NAME: 'sevenbowls_test' }).appUser,
      'sevenbowls_test_app',
    );
  });

  test('a missing database setting stops the start with its name', () => {
    assert.throws(() => loadConfig({ ...BASE, DB_PASSWORD: '' }), /DB_PASSWORD/);
    assert.throws(() => loadConfig({ ...BASE, DB_HOST: undefined }), /DB_HOST/);
  });

  test('a malformed port is refused, not replaced', () => {
    assert.throws(() => loadConfig({ ...BASE, PORT: '70000' }), /PORT/);
    assert.throws(() => loadConfig({ ...BASE, DB_PORT: 'abc' }), /DB_PORT/);
  });

  test('the app role must be a plain name and must not be the owner', () => {
    assert.throws(() => loadConfig({ ...BASE, DB_APP_USER: 'x"; DROP ROLE y; --' }), /DB_APP_USER/);
    assert.throws(() => loadConfig({ ...BASE, DB_APP_USER: 'sevenbowls' }), /must differ/);
  });
});

describe('loadConfig: proxy, admin area and limits', () => {
  test('defaults: one proxy hop, admin area on and unrestricted, no public URL', () => {
    const config = loadConfig(BASE);

    assert.equal(config.trustProxy, 1);
    assert.equal(config.admin.enabled, true);
    assert.equal(config.admin.allowedNetworks, null);
    assert.equal(config.publicUrl, undefined);
    assert.equal(config.isProduction, false);
    assert.ok(config.rateLimit.adminAuth.max < config.rateLimit.auth.max);
  });

  test('ADMIN_ENABLED takes true/false/1/0 and refuses anything else', () => {
    assert.equal(loadConfig({ ...BASE, ADMIN_ENABLED: 'false' }).admin.enabled, false);
    assert.equal(loadConfig({ ...BASE, ADMIN_ENABLED: '0' }).admin.enabled, false);
    assert.equal(loadConfig({ ...BASE, ADMIN_ENABLED: 'TRUE' }).admin.enabled, true);
    assert.throws(() => loadConfig({ ...BASE, ADMIN_ENABLED: 'no' }), /ADMIN_ENABLED/);
  });

  test('ADMIN_ALLOWED_NETWORKS is parsed, and a typo stops the start', () => {
    const config = loadConfig({ ...BASE, ADMIN_ALLOWED_NETWORKS: '10.0.0.0/8, fd00::/8' });
    assert.deepEqual(config.admin.allowedNetworks?.entries, ['10.0.0.0/8', 'fd00::/8']);
    assert.throws(
      () => loadConfig({ ...BASE, ADMIN_ALLOWED_NETWORKS: '10.0.0/8' }),
      /ADMIN_ALLOWED_NETWORKS/,
    );
  });

  test('PUBLIC_URL loses its trailing slash and must be http(s)', () => {
    assert.equal(
      loadConfig({ ...BASE, PUBLIC_URL: 'https://sevenbowls.example/' }).publicUrl,
      'https://sevenbowls.example',
    );
    assert.throws(() => loadConfig({ ...BASE, PUBLIC_URL: 'ftp://x.example' }), /PUBLIC_URL/);
    assert.throws(() => loadConfig({ ...BASE, PUBLIC_URL: 'sevenbowls.example' }), /PUBLIC_URL/);
  });

  test('TRUST_PROXY must be a whole number', () => {
    assert.equal(loadConfig({ ...BASE, TRUST_PROXY: '0' }).trustProxy, 0);
    assert.throws(() => loadConfig({ ...BASE, TRUST_PROXY: 'true' }), /TRUST_PROXY/);
  });
});
