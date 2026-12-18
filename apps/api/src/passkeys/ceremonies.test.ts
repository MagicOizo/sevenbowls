import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { createCeremonyStore } from './ceremonies.js';

describe('passkey ceremonies', () => {
  test('a challenge is taken once, for its purpose and user only', () => {
    const store = createCeremonyStore();
    const id = store.start('admin-add', 'c1', 'uA');
    assert.equal(store.take(id, 'admin-add', 'uA'), 'c1');
    assert.equal(store.take(id, 'admin-add', 'uA'), null);

    // A wrong purpose or user uses it up all the same: no second try.
    const other = store.start('admin-sign-in', 'c2', null);
    assert.equal(store.take(other, 'admin-add', null), null);
    assert.equal(store.take(other, 'admin-sign-in', null), null);
    const mine = store.start('admin-setup', 'c3', 'uA');
    assert.equal(store.take(mine, 'admin-setup', 'uB'), null);
    assert.equal(store.size, 0);
    assert.equal(store.take(42, 'admin-setup', null), null);
  });

  test('a challenge expires', () => {
    let time = 0;
    const store = createCeremonyStore({ ttlMs: 1000, now: () => time });
    const id = store.start('admin-sign-in', 'c', null);
    time = 1000;
    assert.equal(store.take(id, 'admin-sign-in', null), null);
  });

  test('the store never grows past its limit; the oldest gives way', () => {
    let time = 0;
    const store = createCeremonyStore({ ttlMs: 1000, limit: 3, now: () => time });
    const first = store.start('admin-sign-in', 'a', null);
    store.start('admin-sign-in', 'b', null);
    store.start('admin-sign-in', 'c', null);
    const fourth = store.start('admin-sign-in', 'd', null);
    assert.equal(store.size, 3);
    assert.equal(store.take(first, 'admin-sign-in', null), null);
    assert.equal(store.take(fourth, 'admin-sign-in', null), 'd');

    // Expired ones are cleared before anyone gives way.
    time = 2000;
    store.start('admin-sign-in', 'e', null);
    assert.equal(store.size, 1);
  });
});
