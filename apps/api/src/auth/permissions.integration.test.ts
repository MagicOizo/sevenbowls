import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import {
  type Permission,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  ROLES,
  roleHasPermission,
} from '@sevenbowls/shared';

import type { Pool } from '../db/pool.js';
import { insertUsers, USERS } from '../test/fixtures.js';
import { FAMILY_A, migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { getEffectivePermissions, hasPermission } from './permissions.js';

/**
 * The rights matrix (Notes/sevenbowls-plan.md §2.4) checked against the real
 * tables, through the app role — every role against every permission.
 */
describe('rights matrix', () => {
  let owner: Pool | undefined;
  let app: Pool | undefined;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    app = await migratedWithAppRole(opened);
    await insertUsers(owner, Object.values(USERS));
  });

  after(async () => {
    await app?.end();
    await owner?.end();
  });

  test('the database holds exactly the matrix of @sevenbowls/shared', async (t) => {
    if (!owner) return t.skip('no database');
    const result = await owner.query<{ role_id: string; permission_id: string }>(
      'SELECT role_id, permission_id FROM role_permissions ORDER BY role_id, permission_id',
    );
    const inDatabase: Record<string, string[]> = {};
    for (const row of result.rows) (inDatabase[row.role_id] ??= []).push(row.permission_id);

    const expected = Object.fromEntries(
      Object.entries(ROLE_PERMISSIONS).map(([role, permissions]) => [
        role,
        [...permissions].sort(),
      ]),
    );
    assert.deepEqual(
      inDatabase,
      expected,
      'ROLE_PERMISSIONS changed: write a migration that brings role_permissions along',
    );
  });

  test('every role against every permission', async (t) => {
    if (!app) return t.skip('no database');
    for (const user of Object.values(USERS)) {
      for (const permission of Object.values(PERMISSIONS) as Permission[]) {
        assert.equal(
          await hasPermission(app, user.id, permission),
          roleHasPermission(user.role, permission),
          `${user.role} / ${permission}`,
        );
      }
    }
  });

  test('effective permissions list the role, sorted', async (t) => {
    if (!app) return t.skip('no database');
    assert.deepEqual(
      await getEffectivePermissions(app, USERS.child.id),
      [...ROLE_PERMISSIONS[ROLES.CHILD]].sort(),
    );
  });

  test('a locked family and a disabled user hold nothing', async (t) => {
    if (!app || !owner) return t.skip('no database');
    await owner.query(`UPDATE families SET status = 'locked' WHERE id = $1`, [FAMILY_A.id]);
    try {
      assert.equal(await hasPermission(app, USERS.familyAdmin.id, PERMISSIONS.DISHES_READ), false);
      assert.deepEqual(await getEffectivePermissions(app, USERS.member.id), []);
    } finally {
      await owner.query(`UPDATE families SET status = 'active' WHERE id = $1`, [FAMILY_A.id]);
    }

    await owner.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [USERS.serverAdmin.id]);
    try {
      assert.equal(await hasPermission(app, USERS.serverAdmin.id, PERMISSIONS.ADMIN_USERS), false);
    } finally {
      await owner.query(`UPDATE users SET status = 'active' WHERE id = $1`, [USERS.serverAdmin.id]);
    }
  });

  test('the database refuses a family-less family role and a server admin in a family', async (t) => {
    if (!owner) return t.skip('no database');
    await assert.rejects(
      insertUsers(owner, [{ id: 'uXXXXXXXXXX2', familyId: null, role: ROLES.MEMBER }]),
      /foreign key/,
    );
    await assert.rejects(
      insertUsers(owner, [{ id: 'uXXXXXXXXXX3', familyId: FAMILY_A.id, role: ROLES.SERVER_ADMIN }]),
      /foreign key/,
    );
  });

  test('a role cannot be handed a permission of the other scope', async (t) => {
    if (!owner) return t.skip('no database');
    await assert.rejects(
      owner.query(
        `INSERT INTO role_permissions (role_id, permission_id, scope) VALUES ('server_admin', 'dishes.read', 'instance')`,
      ),
      /foreign key/,
    );
  });

  test('e-mail addresses are unique per family and among server admins', async (t) => {
    if (!owner) return t.skip('no database');
    const email = 'same@test.example';
    await insertUsers(owner, [
      { id: 'uDDDDDDDDDD2', familyId: FAMILY_A.id, role: ROLES.MEMBER, email },
      { id: 'uDDDDDDDDDD3', familyId: 'fBBBBBBBBBBB', role: ROLES.MEMBER, email },
      { id: 'uDDDDDDDDDD4', familyId: null, role: ROLES.SERVER_ADMIN, email },
    ]);
    await assert.rejects(
      insertUsers(owner, [{ id: 'uDDDDDDDDDD5', familyId: null, role: ROLES.SERVER_ADMIN, email }]),
      /duplicate key/,
    );
  });
});
