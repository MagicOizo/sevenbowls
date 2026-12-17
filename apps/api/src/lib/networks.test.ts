import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseNetworkList } from './networks.js';

test('CIDRs and single addresses, IPv4 and IPv6', () => {
  const list = parseNetworkList('192.168.0.0/16, 10.1.2.3, fd00::/8');

  assert.equal(list.contains('192.168.40.7'), true);
  assert.equal(list.contains('10.1.2.3'), true);
  assert.equal(list.contains('10.1.2.4'), false);
  assert.equal(list.contains('fd12:3456::1'), true);
  assert.equal(list.contains('2001:db8::1'), false);
  assert.equal(list.contains('203.0.113.9'), false);
});

test('an IPv4 client on a dual-stack socket still matches its IPv4 network', () => {
  const list = parseNetworkList('192.168.0.0/16');
  assert.equal(list.contains('::ffff:192.168.1.20'), true);
  assert.equal(list.contains('::ffff:203.0.113.9'), false);
});

test('no address, or garbage, is never inside', () => {
  const list = parseNetworkList('0.0.0.0/0');
  assert.equal(list.contains(undefined), false);
  assert.equal(list.contains('not-an-ip'), false);
});

test('malformed entries are refused', () => {
  for (const bad of ['10.0.0/8', '10.0.0.0/33', 'fd00::/129', 'host.example', '10.0.0.0/8/1']) {
    assert.throws(() => parseNetworkList(bad), Error, bad);
  }
});

test('an empty list contains nothing', () => {
  assert.deepEqual(parseNetworkList(' , ').entries, []);
});
