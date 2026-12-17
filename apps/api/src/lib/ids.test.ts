import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ID_ALPHABET, generateId, isEntityId } from './ids.js';

describe('public IDs', () => {
  test('a family ID is f plus 11 characters of the alphabet', () => {
    for (let run = 0; run < 200; run += 1) {
      const id = generateId('family');
      assert.equal(id.length, 12);
      assert.equal(id[0], 'f');
      assert.ok(isEntityId('family', id), id);
    }
  });

  test('the alphabet leaves out the look-alikes', () => {
    for (const ambiguous of ['0', 'O', '1', 'I', 'l']) {
      assert.ok(!ID_ALPHABET.includes(ambiguous), ambiguous);
    }
  });

  test('the migration CHECK pattern accepts exactly what the alphabet allows', () => {
    // Mirrors the CHECK on families.id in migration 001, so the two cannot drift.
    const checkPattern = /^f[2-9A-HJ-NP-Za-km-z]{11}$/;
    for (const char of ID_ALPHABET) {
      assert.ok(checkPattern.test(`f${char.repeat(11)}`), char);
    }
    for (const char of ['0', '1', 'I', 'O', 'l', '-', '_']) {
      assert.ok(!checkPattern.test(`f${char.repeat(11)}`), char);
    }
  });

  test('malformed IDs are refused', () => {
    assert.ok(!isEntityId('family', 'x23456789ABC'));
    assert.ok(!isEntityId('family', 'f23456789AB'));
    assert.ok(!isEntityId('family', 'f2345678900l'));
    assert.ok(!isEntityId('family', 42));
  });
});
