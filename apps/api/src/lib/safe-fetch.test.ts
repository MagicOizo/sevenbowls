import assert from 'node:assert/strict';
import type { LookupAddress } from 'node:dns';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { brotliCompressSync, gzipSync } from 'node:zlib';

import {
  createSafeFetch,
  isOpenAddress,
  safeFetch,
  type SafeFetchParts,
  SafeFetchError,
  type SafeFetchReason,
} from './safe-fetch.js';

const OPTIONS = { maxBytes: 1000, accept: '*/*', allowPrivate: false };

const failsWith = (reason: SafeFetchReason) => (error: unknown) => {
  assert.ok(error instanceof SafeFetchError, String(error));
  assert.equal(error.reason, reason, error.message);
  return true;
};

describe('which addresses may be opened', () => {
  const NEVER = [
    '0.0.0.0',
    '127.0.0.1',
    '127.9.9.9',
    '169.254.169.254',
    '192.0.2.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fe80::1',
    'fe80::1%eth0',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:8.8.8.8',
    '::7f00:1',
    '64:ff9b::7f00:1',
    '64:ff9b:1::1',
    '2002:7f00:1::1',
    '2001:0:1::1',
    '2001:db8::1',
    'nonsense',
    '',
  ];
  const PRIVATE = [
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.178.1',
    '100.64.0.1',
    'fc00::1',
    'fd12:3456::1',
  ];
  const PUBLIC = ['1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '2a01:4f8::1'];

  for (const address of NEVER) {
    test(`never ${address || '(empty)'}`, () => {
      assert.equal(isOpenAddress(address, false), false);
      assert.equal(isOpenAddress(address, true), false);
    });
  }
  for (const address of PRIVATE) {
    test(`${address} only when private networks are allowed`, () => {
      assert.equal(isOpenAddress(address, false), false);
      assert.equal(isOpenAddress(address, true), true);
    });
  }
  for (const address of PUBLIC) {
    test(`${address} always`, () => assert.equal(isOpenAddress(address, false), true));
  }
});

describe('refused before anything is opened', () => {
  for (const url of [
    'http://127.0.0.1/',
    'http://127.1/',
    'http://0x7f.1/',
    'http://2130706433/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://192.168.178.1/',
    'ftp://example.org/',
    'file:///etc/passwd',
    'https://user:secret@example.org/',
    'https://example.org:5432/',
  ]) {
    test(url, () => assert.rejects(safeFetch(url, OPTIONS), failsWith('address')));
  }
});

describe('the guarded fetch', () => {
  let server: Server;
  let port: number;
  let hits: string[] = [];
  const routes: Record<string, RequestListener> = {
    '/plain': (req, res) => {
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers.referer, undefined);
      res.setHeader('Set-Cookie', 'a=b').setHeader('Content-Type', 'text/html').end('hello');
    },
    '/gzip': (_req, res) => void res.setHeader('Content-Encoding', 'gzip').end(gzipSync('hello')),
    '/br': (_req, res) =>
      void res.setHeader('Content-Encoding', 'br').end(brotliCompressSync('hello')),
    '/bomb': (_req, res) =>
      void res.setHeader('Content-Encoding', 'gzip').end(gzipSync(Buffer.alloc(5_000_000))),
    '/broken': (_req, res) => void res.setHeader('Content-Encoding', 'gzip').end('not gzip'),
    '/odd': (_req, res) => void res.setHeader('Content-Encoding', 'zstd').end('x'),
    '/cut': (_req, res) => {
      res.writeHead(200, { 'Content-Length': '100', 'Content-Encoding': 'gzip' });
      res.write(gzipSync('hello').subarray(0, 12));
      setTimeout(() => res.destroy(), 20);
    },
    '/big': (_req, res) => void res.end('x'.repeat(2000)),
    '/missing': (_req, res) => void res.writeHead(404).end('no'),
    '/slow': (_req, res) => void res.write('a'),
    '/silent': () => {},
    '/hop': (_req, res) => void res.writeHead(302, { Location: '/plain' }).end(),
    '/loop': (_req, res) => void res.writeHead(302, { Location: '/loop' }).end(),
    '/inward': (_req, res) =>
      void res.writeHead(302, { Location: `http://inside.test:${port}/plain` }).end(),
    '/literal': (_req, res) =>
      void res.writeHead(302, { Location: `http://127.0.0.2:${port}/plain` }).end(),
    '/scheme': (_req, res) => void res.writeHead(302, { Location: 'file:///etc/passwd' }).end(),
  };

  before(async () => {
    server = createServer((req, res) => {
      hits.push(`${req.headers.host} ${req.url}`);
      routes[req.url ?? '']?.(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });

  /** A world in which 127.0.0.1 is "outside" and 127.0.0.2 and 127.0.0.3 are "inside". */
  const NAMES: Record<string, string[]> = {
    'outside.test': ['127.0.0.1'],
    'inside.test': ['127.0.0.2'],
    'mixed.test': ['127.0.0.3', '127.0.0.1'],
  };
  const resolve = ((
    name: string,
    _options: object,
    callback: (error: Error | null, addresses: LookupAddress[]) => void,
  ) => {
    const found = NAMES[name];
    if (!found) callback(Object.assign(new Error('x'), { code: 'ENOTFOUND' }), []);
    else
      callback(
        null,
        found.map((address) => ({ address, family: 4 })),
      );
  }) as unknown as SafeFetchParts['resolve'];
  const get = (path: string, options: object = {}, host = 'outside.test', timeoutMs = 2000) => {
    hits = [];
    const fetchIt = createSafeFetch({
      resolve,
      timeoutMs,
      isOpen: (address) => address === '127.0.0.1',
      ports: [String(port)],
    });
    return fetchIt(`http://${host}:${port}${path}`, { ...OPTIONS, ...options });
  };

  test('answers with body, type and final address; sends no cookie or referrer', async () => {
    const result = await get('/hop');
    assert.equal(result.body.toString(), 'hello');
    assert.equal(result.contentType, 'text/html');
    assert.equal(result.url, `http://outside.test:${port}/plain`);
  });

  test('decompresses gzip and brotli', async () => {
    assert.equal((await get('/gzip')).body.toString(), 'hello');
    assert.equal((await get('/br')).body.toString(), 'hello');
  });

  test('counts the size after decompression, and cuts when told to', async () => {
    await assert.rejects(get('/bomb'), failsWith('size'));
    await assert.rejects(get('/big'), failsWith('size'));
    assert.equal((await get('/bomb', { truncate: true })).body.length, 1000);
    assert.equal((await get('/big', { truncate: true })).body.length, 1000);
  });

  test('a name that leads inside is refused, and nothing is sent', async () => {
    await assert.rejects(get('/plain', {}, 'inside.test'), failsWith('address'));
    assert.deepEqual(hits, []);
  });

  test('of several addresses only the open one is used', async () => {
    assert.equal((await get('/plain', {}, 'mixed.test')).body.toString(), 'hello');
  });

  test('a redirect is checked like the first address', async () => {
    for (const path of ['/inward', '/literal', '/scheme']) {
      await assert.rejects(get(path), failsWith('address'));
      assert.deepEqual(hits, [`outside.test:${port} ${path}`]);
    }
  });

  test('gives up on a redirect loop, an error status, an unknown name', async () => {
    await assert.rejects(get('/loop'), failsWith('redirects'));
    assert.equal(hits.length, 6);
    await assert.rejects(get('/missing'), failsWith('status'));
    await assert.rejects(get('/plain', {}, 'nowhere.test'), failsWith('network'));
  });

  test('broken, cut off and unknown encodings fail, they do not hang', async () => {
    await assert.rejects(get('/broken'), failsWith('network'));
    await assert.rejects(get('/cut'), failsWith('network'));
    await assert.rejects(get('/odd'), failsWith('type'));
  });

  test('the time limit covers waiting and reading', async () => {
    await assert.rejects(get('/silent', {}, 'outside.test', 150), failsWith('timeout'));
    await assert.rejects(get('/slow', {}, 'outside.test', 150), failsWith('timeout'));
  });

  test('a type that is not wanted is refused', async () => {
    await assert.rejects(get('/plain', { acceptsType: () => false }), failsWith('type'));
  });
});
