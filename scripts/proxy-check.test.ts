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
  ADMIN_PATHS,
  envFile,
  HOST,
  judge,
  LOOKALIKE_PATHS,
  nginxConfig,
  parseAnswer,
  phaseA,
  phaseB,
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

  test('the env file gives the Traefik example everything it requires', () => {
    const example = readFileSync(join(ROOT, 'docker-compose.override.example.yml'), 'utf8');
    const env = envFile('key', '');
    const required = [...example.matchAll(/\$\{(\w+):\?/g)].map((m) => m[1]);
    assert.ok(required.length >= 3);
    for (const name of required) assert.match(env, new RegExp(`^${name}=.+$`, 'm'), name);
  });
});
