import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { describe, test } from 'node:test';

import { listenFirst, PortInUseError } from './listen-first.js';

describe('listenFirst', () => {
  test('answers 503 while starting, then the app', async () => {
    const { server, serve } = await listenFirst(0, '127.0.0.1');
    try {
      const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/api/v1/version`;
      const starting = await fetch(url);
      assert.equal(starting.status, 503);
      assert.equal(starting.headers.get('retry-after'), '5');
      assert.equal(
        ((await starting.json()) as { error: { code: string } }).error.code,
        'maintenance',
      );

      serve((_req, res) => res.end('ready'));
      const ready = await fetch(url);
      assert.equal(ready.status, 200);
      assert.equal(await ready.text(), 'ready');
    } finally {
      server.close();
    }
  });

  test('a taken port fails at once, before anything else could happen', async () => {
    const first = await listenFirst(0, '127.0.0.1');
    try {
      const { port } = first.server.address() as AddressInfo;
      await assert.rejects(listenFirst(port, '127.0.0.1'), PortInUseError);
    } finally {
      first.server.close();
    }
  });
});
