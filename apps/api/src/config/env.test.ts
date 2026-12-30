import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';

import { DEFAULT_MAINTENANCE_FILE, loadConfig, loadDatabaseConfig } from './env.js';

const BASE = {
  DB_HOST: 'db',
  DB_USER: 'sevenbowls',
  DB_PASSWORD: 'secret',
  DB_NAME: 'sevenbowls',
  CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  PUBLIC_URL: 'https://sevenbowls.example',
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
  test('defaults: loopback as the only proxy, admin area on and unrestricted, no public URL', () => {
    const config = loadConfig(BASE);

    assert.deepEqual(config.trustProxy.entries, ['loopback']);
    assert.ok(config.trustProxy.contains('127.0.0.1'));
    assert.ok(config.trustProxy.contains('::1'));
    assert.ok(!config.trustProxy.contains('172.30.247.1'));
    assert.equal(config.admin.enabled, true);
    assert.equal(config.admin.allowedNetworks, null);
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

  test('PUBLIC_URL is required, loses its trailing slash and must be http(s)', () => {
    assert.equal(
      loadConfig({ ...BASE, PUBLIC_URL: 'https://sevenbowls.example/' }).publicUrl,
      'https://sevenbowls.example',
    );
    assert.throws(() => loadConfig({ ...BASE, PUBLIC_URL: undefined }), /PUBLIC_URL/);
    assert.throws(() => loadConfig({ ...BASE, PUBLIC_URL: ' ' }), /PUBLIC_URL/);
    assert.throws(() => loadConfig({ ...BASE, PUBLIC_URL: 'ftp://x.example' }), /PUBLIC_URL/);
    assert.throws(() => loadConfig({ ...BASE, PUBLIC_URL: 'sevenbowls.example' }), /PUBLIC_URL/);
  });

  test('PUBLIC_URL is a bare origin: no path, query or credentials', () => {
    for (const value of [
      'https://sevenbowls.example/app',
      'https://sevenbowls.example/?x=1',
      'https://sevenbowls.example/#top',
      'https://user:pw@sevenbowls.example',
    ]) {
      assert.throws(() => loadConfig({ ...BASE, PUBLIC_URL: value }), /without a path/, value);
    }
  });

  test('passkeys are bound to the host name of PUBLIC_URL', () => {
    assert.deepEqual(
      loadConfig({ ...BASE, PUBLIC_URL: 'https://Sevenbowls.Example:8443' }).webAuthn,
      {
        rpId: 'sevenbowls.example',
        familyOrigin: 'https://sevenbowls.example:8443',
        adminOrigin: 'https://sevenbowls.example:8443',
      },
    );
    assert.deepEqual(loadConfig({ ...BASE, PUBLIC_URL: 'http://localhost:5173' }).webAuthn, {
      rpId: 'localhost',
      familyOrigin: 'http://localhost:5173',
      adminOrigin: 'http://localhost:5173',
    });
  });

  test('without ADMIN_URL the admin area lives at PUBLIC_URL', () => {
    const config = loadConfig({ ...BASE, PUBLIC_URL: 'https://sevenbowls.example' });
    assert.equal(config.adminUrl, 'https://sevenbowls.example');
    assert.equal(config.adminHost, null);
    assert.equal(loadConfig({ ...BASE, ADMIN_URL: ' ' }).adminHost, null);
  });

  test('ADMIN_URL on a subdomain: admin origin and host, RP ID stays PUBLIC_URL', () => {
    const config = loadConfig({
      ...BASE,
      PUBLIC_URL: 'https://sevenbowls.example',
      ADMIN_URL: 'https://Admin.Sevenbowls.Example/',
    });
    assert.equal(config.publicUrl, 'https://sevenbowls.example');
    assert.equal(config.adminUrl, 'https://admin.sevenbowls.example');
    assert.equal(config.adminHost, 'admin.sevenbowls.example');
    assert.deepEqual(config.webAuthn, {
      rpId: 'sevenbowls.example',
      familyOrigin: 'https://sevenbowls.example',
      adminOrigin: 'https://admin.sevenbowls.example',
    });
    // Deeper subdomains and other ports are fine.
    assert.equal(
      loadConfig({
        ...BASE,
        PUBLIC_URL: 'http://localhost:3200',
        ADMIN_URL: 'http://a.b.localhost:3201',
      }).adminUrl,
      'http://a.b.localhost:3201',
    );
  });

  test('ADMIN_URL must be a bare origin on a subdomain of PUBLIC_URL, with its scheme', () => {
    const at = (PUBLIC_URL: string, ADMIN_URL: string) => () =>
      loadConfig({ ...BASE, PUBLIC_URL, ADMIN_URL });
    const base = 'https://sevenbowls.example';
    assert.throws(at(base, 'https://sevenbowls.example'), /subdomain/);
    assert.throws(at(base, 'https://sevenbowls.example:8443'), /subdomain/);
    assert.throws(at(base, 'https://admin.other.example'), /subdomain/);
    assert.throws(at(base, 'https://xsevenbowls.example'), /subdomain/);
    assert.throws(at(base, 'https://sevenbowls.example.evil'), /subdomain/);
    assert.throws(at('https://192.0.2.1', 'https://admin.example'), /subdomain/);
    assert.throws(at(base, 'http://admin.sevenbowls.example'), /same scheme/);
    assert.throws(at(base, 'https://admin.sevenbowls.example/admin'), /without a path/);
    assert.throws(at(base, 'admin.sevenbowls.example'), /ADMIN_URL must be an absolute URL/);
  });

  test('TRUST_PROXY takes loopback, addresses and networks, IPv4 and IPv6', () => {
    const { trustProxy } = loadConfig({
      ...BASE,
      TRUST_PROXY: 'loopback, 172.30.247.1, 10.0.0.0/8, fd00::/8',
    });

    assert.deepEqual(trustProxy.entries, ['loopback', '172.30.247.1', '10.0.0.0/8', 'fd00::/8']);
    for (const address of [
      '127.0.0.1',
      '::ffff:127.0.0.1',
      '172.30.247.1',
      '10.1.2.3',
      'fd12::1',
    ]) {
      assert.ok(trustProxy.contains(address), address);
    }
    for (const address of ['172.30.247.2', '192.168.1.1', '2001:db8::1']) {
      assert.ok(!trustProxy.contains(address), address);
    }
  });

  test('TRUST_PROXY=none trusts no one, not even loopback', () => {
    const { trustProxy } = loadConfig({ ...BASE, TRUST_PROXY: 'none' });
    assert.deepEqual(trustProxy.entries, ['none']);
    assert.ok(!trustProxy.contains('127.0.0.1'));
  });

  test('TRUST_PROXY refuses hop counts, booleans and typos', () => {
    for (const value of ['1', '0', 'loopback,2', 'true', 'none,10.0.0.0/8', '10.0.0/8', 'proxy']) {
      assert.throws(() => loadConfig({ ...BASE, TRUST_PROXY: value }), /TRUST_PROXY/, value);
    }
    assert.throws(() => loadConfig({ ...BASE, TRUST_PROXY: '1' }), /no longer takes a number/);
  });
});

describe('loadConfig: CONFIG_ENCRYPTION_KEY', () => {
  test('is decoded to 32 bytes', () => {
    const key = randomBytes(32);
    assert.deepEqual(
      loadConfig({ ...BASE, CONFIG_ENCRYPTION_KEY: key.toString('base64') }).configEncryptionKey,
      key,
    );
  });

  test('missing stops the start and says how to make one', () => {
    assert.throws(
      () => loadConfig({ ...BASE, CONFIG_ENCRYPTION_KEY: undefined }),
      /CONFIG_ENCRYPTION_KEY.*openssl rand -base64 32/,
    );
    assert.throws(
      () => loadConfig({ ...BASE, CONFIG_ENCRYPTION_KEY: ' ' }),
      /CONFIG_ENCRYPTION_KEY/,
    );
  });

  test('a key of the wrong length stops the start', () => {
    assert.throws(
      () => loadConfig({ ...BASE, CONFIG_ENCRYPTION_KEY: randomBytes(16).toString('base64') }),
      /CONFIG_ENCRYPTION_KEY is invalid/,
    );
  });
});
