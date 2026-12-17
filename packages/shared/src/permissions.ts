/**
 * The rights model (Notes/sevenbowls-plan.md §2.4, fixed in Slice 3). The names
 * live here because both sides ask the same questions: the API to decide, the
 * web app to decide what to offer. Migration 002 writes the same matrix into
 * the `permissions`, `roles` and `role_permissions` tables, and a test holds
 * the two against each other — a change to the matrix is a new migration.
 *
 * Two kinds of permission that never mix: the server admin's (`admin.*`), who
 * manages the instance and sees no family data (invariant I-2), and the
 * family's, which only count inside the user's own family.
 */

/** Every permission, by its key. */
export const PERMISSIONS = {
  ADMIN_FAMILIES: 'admin.families',
  ADMIN_USERS: 'admin.users',
  ADMIN_SETTINGS: 'admin.settings',

  DISHES_READ: 'dishes.read',
  /** Dishes, and with them the ingredient catalogue and the shop departments. */
  DISHES_WRITE: 'dishes.write',
  /** Soft delete; for good only through the trash. */
  DISHES_DELETE: 'dishes.delete',
  PLAN_READ: 'plan.read',
  /** Fill slots by hand and from a suggestion. */
  PLAN_WRITE: 'plan.write',
  PLAN_DELETE: 'plan.delete',
  SHOPPING_READ: 'shopping.read',
  /** Tick items off and add free items — what a child may do in the shop. */
  SHOPPING_CHECK: 'shopping.check',
  /** Create lists, change any item. */
  SHOPPING_WRITE: 'shopping.write',
  SHOPPING_DELETE: 'shopping.delete',
  FAMILY_MEMBERS: 'family.members',
  /** Family settings, including the sign-in method and its OIDC configuration. */
  FAMILY_SETTINGS: 'family.settings',
  /** Restore from the trash and delete for good. */
  FAMILY_TRASH: 'family.trash',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

/** The server admin's permissions; only valid under /admin/ (invariant I-5). */
export const ADMIN_PERMISSIONS = [
  PERMISSIONS.ADMIN_FAMILIES,
  PERMISSIONS.ADMIN_USERS,
  PERMISSIONS.ADMIN_SETTINGS,
] as const satisfies readonly Permission[];

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

/** The permissions that count inside a family. */
export const FAMILY_PERMISSIONS = Object.values(PERMISSIONS).filter(
  (permission): permission is Exclude<Permission, AdminPermission> =>
    !(ADMIN_PERMISSIONS as readonly string[]).includes(permission),
);

export type FamilyPermission = Exclude<Permission, AdminPermission>;

/** Whether a value names any permission. */
export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && (Object.values(PERMISSIONS) as string[]).includes(value);
}

/** Whether a permission is one of the server admin's. */
export function isAdminPermission(permission: Permission): permission is AdminPermission {
  return (ADMIN_PERMISSIONS as readonly string[]).includes(permission);
}

/** The four system roles. A user holds exactly one. */
export const ROLES = {
  SERVER_ADMIN: 'server_admin',
  FAMILY_ADMIN: 'family_admin',
  MEMBER: 'member',
  CHILD: 'child',
} as const;

export type Role = (typeof ROLES)[keyof typeof ROLES];

/** The roles a family member can hold; the server admin has no family. */
export const FAMILY_ROLES = [ROLES.FAMILY_ADMIN, ROLES.MEMBER, ROLES.CHILD] as const;

export type FamilyRole = (typeof FAMILY_ROLES)[number];

/** Whether a value names a role. */
export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (Object.values(ROLES) as string[]).includes(value);
}

const CHILD_PERMISSIONS = [
  PERMISSIONS.DISHES_READ,
  PERMISSIONS.PLAN_READ,
  PERMISSIONS.SHOPPING_READ,
  PERMISSIONS.SHOPPING_CHECK,
] as const satisfies readonly FamilyPermission[];

const MEMBER_PERMISSIONS = [
  ...CHILD_PERMISSIONS,
  PERMISSIONS.DISHES_WRITE,
  PERMISSIONS.DISHES_DELETE,
  PERMISSIONS.PLAN_WRITE,
  PERMISSIONS.PLAN_DELETE,
  PERMISSIONS.SHOPPING_WRITE,
  PERMISSIONS.SHOPPING_DELETE,
] as const satisfies readonly FamilyPermission[];

/**
 * The matrix (decided with the author, 2026-12-17). Each role lists what it
 * may do in full, so the table reads without following chains — the
 * spreads above only save typing.
 */
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  [ROLES.SERVER_ADMIN]: ADMIN_PERMISSIONS,
  [ROLES.FAMILY_ADMIN]: [
    ...MEMBER_PERMISSIONS,
    PERMISSIONS.FAMILY_MEMBERS,
    PERMISSIONS.FAMILY_SETTINGS,
    PERMISSIONS.FAMILY_TRASH,
  ],
  [ROLES.MEMBER]: MEMBER_PERMISSIONS,
  [ROLES.CHILD]: CHILD_PERMISSIONS,
};

/** Whether a role carries a permission, by the matrix alone. */
export function roleHasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
