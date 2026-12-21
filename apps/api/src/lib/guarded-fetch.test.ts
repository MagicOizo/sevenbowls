import assert from 'node:assert/strict';
import type { LookupAddress } from 'node:dns';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';

import { createGuardedFetch } from './guarded-fetch.js';
import { SafeFetchError, type SafeFetchParts, type SafeFetchReason } from './safe-fetch.js';

const failsWith = (reason: SafeFetchReason) => (error: unknown) => {
  assert.ok(error instanceof SafeFetchError, String(error));
  assert.equal(error.reason, reason, error.message);
  return true;
};

describe('the fetch of the sign-in providers: refused before anything is opened', () => {
  const guarded = createGuardedFetch({ allowPrivate: true });
  for (const url of [
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://169.254.169.254/latest/meta-data/',
    'file:///etc/passwd',
    'https://user:secret@example.org/',
  ]) {
    test(url, () => assert.rejects(guarded(url), failsWith('address')));
  }

  test('a private address only when allowed', async () => {
    const strict = createGuardedFetch({ allowPrivate: false });
    await assert.rejects(strict('https://192.168.178.1/'), failsWith('address'));
    await assert.rejects(strict('https://example.org:9443/'), failsWith('address'));
  });
});

describe('the fetch of the sign-in providers', () => {
  let server: Server;
  let port: number;
  let received: { method?: string; body: string; type?: string } = { body: '' };
  const routes: Record<string, RequestListener> = {
    '/json': (_req, res) =>
      void res.setHeader('Content-Type', 'application/json').end('{"keys":[]}'),
    '/token': (req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        received = {
          ...(req.method ? { method: req.method } : {}),
          body,
          ...(req.headers['content-type'] ? { type: req.headers['content-type'] } : {}),
        };
        res.setHeader('Content-Type', 'application/json').end('{"ok":true}');
      });
    },
    '/hop': (_req, res) => void res.writeHead(302, { Location: '/json' }).end(),
    '/big': (_req, res) => void res.end('x'.repeat(2000)),
    '/silent': () => {},
    '/empty': (_req, res) => void res.writeHead(204).end(),
  };

  before(async () => {
    server = createServer((req, res) => routes[req.url ?? '']?.(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });

  const resolve = ((
    name: string,
    _options: object,
    callback: (error: Error | null, addresses: LookupAddress[]) => void,
  ) => {
    if (name === 'provider.test') callback(null, [{ address: '127.0.0.1', family: 4 }]);
    else if (name === 'inside.test') callback(null, [{ address: '127.0.0.2', family: 4 }]);
    else callback(Object.assign(new Error('x'), { code: 'ENOTFOUND' }), []);
  }) as unknown as SafeFetchParts['resolve'];

  const make = (timeoutMs = 2000) =>
    createGuardedFetch({
      allowPrivate: false,
      maxBytes: 1000,
      parts: {
        resolve,
        timeoutMs,
        isOpen: (address) => address === '127.0.0.1',
        ports: [String(port)],
      },
    });
  const url = (path: string, host = 'provider.test') => `http://${host}:${port}${path}`;

  test('answers as a Response with status, headers and body', async () => {
    const response = await make()(url('/json'));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.deepEqual(await response.json(), { keys: [] });
  });

  test('sends method and body (the token exchange is a POST)', async () => {
    const response = await make()(url('/token'), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: 'abc' }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(received, {
      method: 'POST',
      body: 'grant_type=authorization_code&code=abc',
      type: 'application/x-www-form-urlencoded',
    });
  });

  test('follows no redirect: openid-client judges it', async () => {
    const response = await make()(url('/hop'));
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/json');
  });

  test('a status without a body', async () => {
    assert.equal((await make()(url('/empty'))).status, 204);
  });

  test('a name that leads inside is refused', async () => {
    await assert.rejects(make()(url('/json', 'inside.test')), failsWith('address'));
  });

  test('an unknown name is a network failure with its code', async () => {
    await assert.rejects(make()(url('/json', 'nowhere.test')), (error: unknown) => {
      assert.ok(error instanceof SafeFetchError);
      assert.equal(error.reason, 'network');
      assert.match(error.message, /ENOTFOUND/);
      return true;
    });
  });

  test('a size limit and a time limit', async () => {
    await assert.rejects(make()(url('/big')), failsWith('size'));
    await assert.rejects(make(200)(url('/silent')), failsWith('timeout'));
  });
});
