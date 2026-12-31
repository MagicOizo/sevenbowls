/**
 * The pure parts of the proxy check (scripts/proxy-check.ts): how an answer
 * is read and judged, what the cases demand, and that the nginx and Traefik
 * file examples still have what the check replaces. The check itself needs Docker and runs in the
 * `Image & release` workflow and with `npm run check:proxy`.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import {
  ADDRESSES,
  ADMIN_HOST,
  ADMIN_PATHS,
  envFile,
  EXAMPLES,
  HOST,
  judge,
  LOOKALIKE_PATHS,
  nginxConfig,
  parseAnswer,
  phaseA,
  phaseB,
  phaseC,
  phaseD,
  PROXIES,
  traefikFileConfig,
} from './proxy-check.ts';
import { ROOT } from './repo-files.ts';

describe('parseAnswer', () => {
  test('reads status, Location and the markers of the app and its admin gate', () => {
    const answer = parseAnswer(
      [
        'HTTP/2 308',
        'location: /admin/',
        "content-security-policy: default-src 'self'",
        'X-Robots-Tag: noindex, nofollow',
        '',
      ].join('\r\n'),
    );
    assert.deepEqual(answer, {
      status: 308,
      location: '/admin/',
      fromApp: true,
      adminArea: true,
    });
  });

  test("a proxy's own answer is not the app's, even with nosniff", () => {
    const answer = parseAnswer('HTTP/1.1 404 Not Found\r\nx-content-type-options: nosniff\r\n');
    assert.equal(answer.fromApp, false);
    assert.equal(answer.adminArea, false);
  });

  test('no answer at all is status 0', () => {
    assert.equal(parseAnswer('').status, 0);
  });
});

describe('judge', () => {
  const answer = { status: 301, location: 'https://a/x', fromApp: false, adminArea: false };

  test('nothing to say when the answer fits', () => {
    assert.deepEqual(
      judge({ status: [301, 308], location: /^https:\/\/a\//, fromApp: false }, answer),
      [],
    );
  });

  test('names every difference', () => {
    const problems = judge(
      { status: 200, location: 'https://b/x', fromApp: true, adminArea: true },
      answer,
    );
    assert.equal(problems.length, 4);
  });
});

describe('the cases', () => {
  test('every admin path is closed from outside and open from the admin network', () => {
    const cases = phaseA();
    for (const path of ADMIN_PATHS) {
      const url = `https://${HOST}${path}`;
      const outside = cases.find((c) => c.url === url && c.client === 'outside');
      const allowed = cases.find((c) => c.url === url && c.client === 'allowed');
      assert.equal(outside?.expect.status, 403, path);
      assert.equal(outside?.expect.fromApp, false, path);
      assert.equal(allowed?.expect.adminArea, true, path);
    }
  });

  test('no lookalike path may reach the admin area', () => {
    const cases = phaseA();
    for (const path of LOOKALIKE_PATHS) {
      const found = cases.find((c) => c.url === `https://${HOST}${path}`);
      assert.equal(found?.client, 'outside', path);
      assert.equal(found?.expect.adminArea, false, path);
    }
  });

  test('a page asked with HEAD must come from the app (Slice 34)', () => {
    const head = phaseA().find((c) => c.method === 'HEAD');
    assert.equal(head?.url, `https://${HOST}/`);
    assert.equal(head?.expect.status, 200);
    assert.equal(head?.expect.fromApp, true);
  });

  test('phase B forges X-Forwarded-For both ways', () => {
    const forged = phaseB().filter((c) => c.headers?.['X-Forwarded-For']);
    assert.ok(forged.some((c) => c.client === 'outside' && c.expect.status === 403));
    assert.ok(forged.some((c) => c.client === 'allowed' && c.expect.status === 200));
  });

  test('with an admin host, the canonical host has no admin area for anyone (Slice 41)', () => {
    for (const test of [...phaseC(), ...phaseD()]) {
      if (new URL(test.url).hostname !== HOST) continue;
      assert.notEqual(test.expect.adminArea, true, test.name);
      assert.notEqual(test.expect.status, 403, test.name);
    }
    for (const path of ADMIN_PATHS) {
      for (const client of ['outside', 'allowed']) {
        const found = phaseC().find(
          (c) => c.url === `https://${HOST}${path}` && c.client === client,
        );
        assert.equal(found?.expect.status, 404, `${path} ${client}`);
        assert.equal(found?.expect.fromApp, true, `${path} ${client}`);
      }
    }
  });

  test('the admin host is closed from outside and serves only /admin/ inside', () => {
    const onAdminHost = phaseC().filter((c) => new URL(c.url).hostname === ADMIN_HOST);
    for (const test of onAdminHost.filter((c) => c.client === 'outside')) {
      assert.equal(test.expect.status, 403, test.name);
    }
    const root = onAdminHost.find(
      (c) => c.client === 'allowed' && c.url === `https://${ADMIN_HOST}/`,
    );
    assert.equal(root?.expect.location, '/admin/');
    for (const path of ['/plan', '/api/v1/version']) {
      const found = onAdminHost.find((c) => c.url === `https://${ADMIN_HOST}${path}`);
      assert.equal(found?.expect.status, 404, path);
    }
  });

  test('phase D forges X-Forwarded-For both ways on the admin host', () => {
    const forged = phaseD().filter((c) => c.headers?.['X-Forwarded-For']);
    assert.ok(forged.every((c) => new URL(c.url).hostname === ADMIN_HOST));
    assert.ok(forged.some((c) => c.client === 'outside' && c.expect.status === 403));
    assert.ok(forged.some((c) => c.client === 'allowed' && c.expect.status === 200));
  });
});

describe('the examples', () => {
  test('the nginx example still has what the check replaces', () => {
    const example = readFileSync(join(ROOT, 'deploy/nginx/sevenbowls.conf'), 'utf8');
    const config = nginxConfig(example, '/certs');
    assert.match(config, /server app:3000;/);
    assert.match(config, new RegExp(`allow ${ADDRESSES.allowed.replaceAll('.', '\\.')};`));
    assert.doesNotMatch(config, /letsencrypt/);
    assert.match(example, new RegExp(`server_name ${HOST.replaceAll('.', '\\.')};`));
  });

  test('a changed nginx example is refused, not checked half', () => {
    assert.throws(() => nginxConfig('server { }', '/certs'), /no longer contains/);
  });

  test('the Traefik file example still has what the check replaces', () => {
    const example = readFileSync(join(ROOT, 'deploy/traefik/sevenbowls.yml'), 'utf8');
    const config = traefikFileConfig(example);
    assert.ok(config.includes("url: 'http://app:3000'"));
    assert.ok(config.includes(`sourceRange: ['${ADDRESSES.allowed}/32']`));
    assert.ok(!config.includes("sourceRange: ['10.8.0.0"));
    // The same names and admin rule as the labels and the nginx example.
    assert.ok(example.includes(`Host(\`${HOST}\`)`));
    assert.ok(example.includes('(Path(`/admin`) || PathPrefix(`/admin/`))'));
  });

  test('the nginx admin-host example still has what the check replaces', () => {
    const example = readFileSync(join(ROOT, EXAMPLES['admin-host'].nginx), 'utf8');
    const config = nginxConfig(example, '/certs', 'admin-host');
    assert.match(config, /server app:3000;/);
    assert.doesNotMatch(config, /letsencrypt|\/etc\/ssl/);
    assert.match(example, new RegExp(`server_name ${ADMIN_HOST.replaceAll('.', '\\.')};`));
    // The canonical host keeps no admin location: the app answers /admin/ there.
    assert.doesNotMatch(example, /location =? ?\/admin/);
  });

  test('the Traefik admin-host examples route the whole admin host, and only it', () => {
    const file = readFileSync(join(ROOT, EXAMPLES['admin-host'].traefikFile), 'utf8');
    const config = traefikFileConfig(file, 'admin-host');
    assert.ok(config.includes(`sourceRange: ['${ADDRESSES.allowed}/32']`));
    assert.ok(file.includes(`rule: Host(\`${ADMIN_HOST}\`)`));
    const labels = readFileSync(join(ROOT, EXAMPLES['admin-host'].override), 'utf8');
    assert.ok(labels.includes('sevenbowls-admin.rule: Host(`${SEVENBOWLS_ADMIN_HOST:?'));
    for (const example of [file, labels]) assert.ok(!example.includes('PathPrefix(`/admin/`)'));
  });

  test('a changed Traefik file example is refused, not checked half', () => {
    assert.throws(() => traefikFileConfig('http: {}'), /no longer contains/);
  });

  test('the app trusts every proxy of the check, and only those', () => {
    const trusted = /^TRUST_PROXY=(.+)$/m.exec(envFile('key', ''))?.[1]?.split(',');
    assert.deepEqual(
      trusted,
      PROXIES.map((proxy) => ADDRESSES[proxy].proxy),
    );
  });

  test('the env file gives each Traefik example everything it requires', () => {
    for (const [variant, env] of [
      ['plain', envFile('key', '')],
      ['admin-host', envFile('key', '', ADMIN_HOST)],
    ] as const) {
      const example = readFileSync(join(ROOT, EXAMPLES[variant].override), 'utf8');
      const required = [...example.matchAll(/\$\{(\w+):\?/g)].map((m) => m[1]);
      assert.ok(required.length >= 3, variant);
      for (const name of required) assert.match(env, new RegExp(`^${name}=.+$`, 'm'), name);
    }
  });

  test('only the admin-host env file sets ADMIN_URL', () => {
    assert.doesNotMatch(envFile('key', ''), /^ADMIN_URL=/m);
    assert.match(
      envFile('key', '', ADMIN_HOST),
      new RegExp(`^ADMIN_URL=https://${ADMIN_HOST}$`, 'm'),
    );
  });
});
