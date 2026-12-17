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
