import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { ROLES } from '@sevenbowls/shared';

import { SETUP_LINK_TTL_MS, setupLinkUrl } from '../admins/setup-links.js';
import { hashToken } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import { freshDatabase, openTestDatabase } from '../test/harness.js';
import { runMigrations } from '../db/migrate.js';
import {
  AdminAlreadyActiveError,
  AdminNotActiveError,
  createAdminRecoveryLink,
  createAdminSetupLink,
} from './admin-create.js';

describe('admin-create', () => {
  let owner: Pool | undefined;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    await freshDatabase(owner);
    await runMigrations(owner, { log: false });
  });

  after(async () => {
    await owner?.end();
  });

  test('creates a pending server admin without a family, and stores only the hash of the link', async (t) => {
    if (!owner) return t.skip('no database');
    const link = await createAdminSetupLink(owner, { email: 'Root@Example.TEST', name: 'Root' });

    assert.equal(link.created, true);
    const user = await owner.query(
      'SELECT family_id, email, display_name, role_id, status FROM users WHERE id = $1',
      [link.userId],
    );
    assert.deepEqual(user.rows[0], {
      family_id: null,
      email: 'root@example.test',
      display_name: 'Root',
      role_id: ROLES.SERVER_ADMIN,
      status: 'pending',
    });
    const tokens = await owner.query<{ token_hash: string; expires_at: Date; kind: string }>(
      'SELECT token_hash, expires_at, kind FROM admin_setup_tokens WHERE user_id = $1',
      [link.userId],
    );
    assert.equal(tokens.rows.length, 1);
    assert.equal(tokens.rows[0]?.token_hash, hashToken(link.token));
    assert.equal(tokens.rows[0]?.kind, 'setup');
    const ttl = (tokens.rows[0]?.expires_at.getTime() ?? 0) - Date.now();
    const limit = SETUP_LINK_TTL_MS.setup;
    assert.ok(ttl > limit - 60_000 && ttl <= limit, String(ttl));
  });

  test('a second run for a pending admin replaces the link', async (t) => {
    if (!owner) return t.skip('no database');
    const first = await createAdminSetupLink(owner, { email: 'second@example.test' });
    const second = await createAdminSetupLink(owner, { email: 'second@example.test' });

    assert.equal(second.created, false);
    assert.equal(second.userId, first.userId);
    const tokens = await owner.query<{ token_hash: string }>(
      'SELECT token_hash FROM admin_setup_tokens WHERE user_id = $1',
      [first.userId],
    );
    assert.deepEqual(
      tokens.rows.map((row) => row.token_hash),
      [hashToken(second.token)],
    );
  });

  test('an admin who is set up already is refused', async (t) => {
    if (!owner) return t.skip('no database');
    const link = await createAdminSetupLink(owner, { email: 'active@example.test' });
    await owner.query(`UPDATE users SET status = 'active' WHERE id = $1`, [link.userId]);
    await assert.rejects(
      createAdminSetupLink(owner, { email: 'active@example.test' }),
      AdminAlreadyActiveError,
    );
  });

  test('a family member with the same address is a different person', async (t) => {
    if (!owner) return t.skip('no database');
    await owner.query(`INSERT INTO families (id, slug, name) VALUES ('fCCCCCCCCCCC', 'c', 'C')`);
    await owner.query(
      `INSERT INTO users (id, family_id, email, display_name, role_id, status)
       VALUES ('uCCCCCCCCCCC', 'fCCCCCCCCCCC', 'both@example.test', 'Both', 'member', 'active')`,
    );
    const link = await createAdminSetupLink(owner, { email: 'both@example.test' });
    assert.equal(link.created, true);
    assert.notEqual(link.userId, 'uCCCCCCCCCCC');
  });

  test('a malformed address is refused before anything is written', async (t) => {
    if (!owner) return t.skip('no database');
    await assert.rejects(createAdminSetupLink(owner, { email: 'not-an-address' }));
  });

  test('a recovery link is only for an active admin, and changes nothing yet', async (t) => {
    if (!owner) return t.skip('no database');
    const setup = await createAdminSetupLink(owner, { email: 'lost@example.test' });
    await assert.rejects(createAdminRecoveryLink(owner, 'lost@example.test'), AdminNotActiveError);

    await owner.query(`UPDATE users SET status = 'active' WHERE id = $1`, [setup.userId]);
    const recovery = await createAdminRecoveryLink(owner, 'Lost@Example.test');
    assert.equal(recovery.userId, setup.userId);
    const tokens = await owner.query<{ token_hash: string; kind: string }>(
      'SELECT token_hash, kind FROM admin_setup_tokens WHERE user_id = $1',
      [setup.userId],
    );
    assert.deepEqual(tokens.rows, [{ token_hash: hashToken(recovery.token), kind: 'recovery' }]);
    const status = await owner.query('SELECT status FROM users WHERE id = $1', [setup.userId]);
    assert.equal(status.rows[0]?.status, 'active');

    await owner.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [setup.userId]);
    await assert.rejects(createAdminRecoveryLink(owner, 'lost@example.test'), AdminNotActiveError);
    await assert.rejects(
      createAdminRecoveryLink(owner, 'nobody@example.test'),
      AdminNotActiveError,
    );
  });

  test('the token travels in the fragment, never in the path or query', () => {
    assert.equal(setupLinkUrl('https://sb.example', 'tok'), 'https://sb.example/admin/setup#tok');
  });
});
