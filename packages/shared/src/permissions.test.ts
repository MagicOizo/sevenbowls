import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ADMIN_PERMISSIONS,
  FAMILY_PERMISSIONS,
  FAMILY_ROLES,
  isAdminPermission,
  isPermission,
  isRole,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  ROLES,
  roleHasPermission,
} from './permissions.js';

test('admin and family permissions split the catalogue without overlap', () => {
  const all = Object.values(PERMISSIONS);
  assert.equal(ADMIN_PERMISSIONS.length + FAMILY_PERMISSIONS.length, all.length);
  for (const permission of ADMIN_PERMISSIONS) {
    assert.ok(permission.startsWith('admin.'), permission);
    assert.equal(isAdminPermission(permission), true);
  }
  for (const permission of FAMILY_PERMISSIONS) assert.equal(isAdminPermission(permission), false);
});

test('the server admin holds no family permission, family roles no admin permission (I-2)', () => {
  assert.deepEqual([...ROLE_PERMISSIONS[ROLES.SERVER_ADMIN]].sort(), [...ADMIN_PERMISSIONS].sort());
  for (const role of FAMILY_ROLES) {
    for (const permission of ROLE_PERMISSIONS[role]) {
      assert.equal(isAdminPermission(permission), false, `${role} holds ${permission}`);
    }
  }
});

test('each role is a strict superset of the one below it', () => {
  const child = ROLE_PERMISSIONS[ROLES.CHILD];
  const member = ROLE_PERMISSIONS[ROLES.MEMBER];
  const familyAdmin = ROLE_PERMISSIONS[ROLES.FAMILY_ADMIN];
  assert.ok(child.every((p) => member.includes(p)) && member.length > child.length);
  assert.ok(member.every((p) => familyAdmin.includes(p)) && familyAdmin.length > member.length);
  assert.deepEqual([...familyAdmin].sort(), [...FAMILY_PERMISSIONS].sort());
});

test('a child may read and tick off, but neither write nor delete', () => {
  assert.equal(roleHasPermission(ROLES.CHILD, PERMISSIONS.SHOPPING_CHECK), true);
  for (const permission of FAMILY_PERMISSIONS) {
    if (/\.(write|delete)$/.test(permission)) {
      assert.equal(roleHasPermission(ROLES.CHILD, permission), false, permission);
    }
  }
});

test('no role lists a permission twice', () => {
  for (const [role, permissions] of Object.entries(ROLE_PERMISSIONS)) {
    assert.equal(new Set(permissions).size, permissions.length, role);
  }
});

test('the guards accept the names and nothing else', () => {
  assert.equal(isPermission('dishes.read'), true);
  assert.equal(isPermission('dishes'), false);
  assert.equal(isRole('child'), true);
  assert.equal(isRole('admin'), false);
});
